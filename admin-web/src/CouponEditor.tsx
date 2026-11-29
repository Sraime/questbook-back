import { useEffect, useState } from 'react';
import { api } from './api';
import { Autocomplete, type Choice } from './Autocomplete';
import { formatDate } from './format';
import type { AdminCoupon, CouponArticle } from './types';

interface CouponEditorProps {
  /// `null` pour un coupon qui n'existe pas encore.
  coupon: AdminCoupon | null;
  onSaved: (coupon: AdminCoupon) => void;
  onDirtyChange: (dirty: boolean) => void;
  onError: (cause: unknown) => void;
}

interface Draft {
  code: string;
  itemId: string | null;
  /// `AAAA-MM-JJ`, tel que le champ date l'ecrit.
  until: string;
  maxUses: string;
  active: boolean;
}

export const articleLabels: Record<CouponArticle['type'], string> = {
  asset: 'Asset',
  scenario: 'Scénario',
  bundle: 'Bundle',
};

/// Sans 0, O, 1, I ni L : un code se recopie depuis un message, souvent a la
/// main, et ces caracteres-la se confondent.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const letters = Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

const pad = (value: number) => String(value).padStart(2, '0');

/// Le jour, dans le fuseau de l'ecran, ou le coupon expire.
const dayOf = (iso: string): string => {
  const date = new Date(iso);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/// La date choisie est incluse : le coupon vaut jusqu'au soir de ce jour-la.
const endOf = (day: string): string => new Date(`${day}T23:59:59.999`).toISOString();

const from = (coupon: AdminCoupon | null): Draft => ({
  code: coupon?.code ?? '',
  itemId: coupon?.item.id ?? null,
  until: coupon ? dayOf(coupon.expiresAt) : dayOf(new Date(Date.now() + 30 * 86_400_000).toISOString()),
  maxUses: String(coupon?.maxUses ?? 100),
  active: coupon?.active ?? true,
});

/// Creer un coupon, ou corriger un coupon existant.
///
/// Le code et l'article se choisissent a la creation et ne bougent plus :
/// ceux qui l'ont deja utilise ont recu cet article-la, par ce code-la.
export function CouponEditor({ coupon, onSaved, onDirtyChange, onError }: CouponEditorProps) {
  const [draft, setDraft] = useState<Draft>(() => from(coupon));
  const [articles, setArticles] = useState<CouponArticle[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (coupon !== null) return;
    api<CouponArticle[]>('/admin/coupons/articles').then(setArticles).catch(onError);
  }, [coupon, onError]);

  const change = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setSaved(false);
    onDirtyChange(true);
  };

  const article =
    coupon?.item ?? articles?.find((each) => each.id === draft.itemId) ?? null;

  const choices: Choice[] = (articles ?? []).map((each) => ({
    id: each.id,
    label: each.title,
    hint: articleLabels[each.type] + (each.available ? '' : ' · retiré de la vente'),
  }));

  const code = draft.code.trim().toUpperCase().replace(/\s+/g, '');
  const uses = Number(draft.maxUses);
  const today = dayOf(new Date().toISOString());
  // Un coupon deja expire doit pouvoir se desactiver sans qu'on lui invente
  // une nouvelle date : celle-ci ne se controle que si elle change.
  const untilChanged = coupon === null || draft.until !== dayOf(coupon.expiresAt);
  const incomplete =
    coupon === null && !/^[A-Z0-9-]{4,32}$/.test(code)
      ? 'Le code tient en 4 à 32 lettres, chiffres ou tirets.'
      : draft.itemId === null
        ? 'Il faut choisir l’article que le coupon donne.'
        : untilChanged && (draft.until === '' || draft.until < today)
          ? 'La date limite ne peut pas être passée.'
          : !Number.isInteger(uses) || uses < 1
            ? 'Le nombre d’utilisations est un entier, au moins 1.'
            : coupon !== null && uses < coupon.usedCount
              ? `Il a déjà servi ${coupon.usedCount} fois : pas moins.`
              : null;

  const save = async () => {
    if (incomplete !== null) return;
    setBusy(true);
    try {
      const fields = {
        ...(untilChanged ? { expiresAt: endOf(draft.until) } : {}),
        maxUses: uses,
        active: draft.active,
      };
      const updated =
        coupon === null
          ? await api<AdminCoupon>('/admin/coupons', {
              method: 'POST',
              body: { ...fields, code, itemId: draft.itemId },
            })
          : await api<AdminCoupon>(`/admin/coupons/${coupon.id}`, { method: 'PATCH', body: fields });

      setDraft(from(updated));
      onDirtyChange(false);
      setSaved(true);
      onSaved(updated);
    } catch (cause) {
      onError(cause);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="detail">
      <header>
        <h2>{coupon === null ? 'Nouveau coupon' : coupon.code}</h2>
        {coupon !== null && (
          <p className="muted">
            Créé le {formatDate(coupon.createdAt)} · utilisé {coupon.usedCount} fois sur{' '}
            {coupon.maxUses}.
          </p>
        )}
      </header>

      <div className="block">
        <h3>Le code</h3>
        {coupon === null ? (
          <div className="code-row">
            <label className="note">
              Ce que le joueur tape dans la boutique. Majuscules et espaces ne comptent pas.
              <input
                value={draft.code}
                onChange={(event) => change({ code: event.target.value })}
                placeholder="NOEL-2026"
                maxLength={40}
                spellCheck={false}
              />
            </label>
            <button onClick={() => change({ code: generateCode() })}>
              Générer
            </button>
          </div>
        ) : (
          <p>
            <code className="coupon-code">{coupon.code}</code>{' '}
            <button
              className="link"
              onClick={() => void navigator.clipboard.writeText(coupon.code)}
            >
              Copier
            </button>
          </p>
        )}
      </div>

      <div className="block">
        <h3>L’article</h3>
        {coupon === null && (
          <Autocomplete
            choices={choices.filter((choice) => choice.id !== draft.itemId)}
            onPick={(choice) => change({ itemId: choice.id })}
            placeholder={articles === null ? 'Chargement…' : 'Chercher un asset, un scénario ou un bundle…'}
            disabled={articles === null}
          />
        )}
        {article === null ? (
          <p className="muted small">Rien encore.</p>
        ) : (
          <ul className="picked">
            <li>
              <span>
                <strong>{article.title}</strong>
                <br />
                <em>
                  {articleLabels[article.type]}
                  {article.available ? '' : ' · retiré de la vente, le coupon le donne quand même'}
                </em>
              </span>
            </li>
          </ul>
        )}
      </div>

      <div className="block">
        <h3>Validité</h3>
        <label className="note">
          Valable jusqu’au, ce jour inclus
          <input
            type="date"
            value={draft.until}
            min={today}
            onChange={(event) => change({ until: event.target.value })}
          />
        </label>

        <label className="note">
          Nombre d’utilisations — un compte ne l’utilise qu’une fois
          <input
            value={draft.maxUses}
            onChange={(event) => change({ maxUses: event.target.value })}
            inputMode="numeric"
          />
        </label>

        <label className="check">
          <input
            type="checkbox"
            checked={draft.active}
            onChange={(event) => change({ active: event.target.checked })}
          />
          <span>
            <strong>Actif</strong>
            <em>Décoché, le code est refusé. Ceux qui l’ont utilisé gardent l’article.</em>
          </span>
        </label>
      </div>

      <div className="save">
        <button onClick={() => void save()} disabled={busy || incomplete !== null}>
          {busy ? 'Enregistrement…' : coupon === null ? 'Créer le coupon' : 'Enregistrer'}
        </button>
        {incomplete !== null && <span className="error">{incomplete}</span>}
        {incomplete === null && saved && <span className="muted">Enregistré.</span>}
      </div>
    </section>
  );
}
