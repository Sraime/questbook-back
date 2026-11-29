import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { articleLabels, CouponEditor } from './CouponEditor';
import { formatDate } from './format';
import type { AdminCoupon } from './types';

interface CouponCatalogueProps {
  onError: (cause: unknown) => void;
}

/// Pourquoi un coupon ne donne plus rien, s'il ne donne plus rien.
function closedReason(coupon: AdminCoupon, now: Date): string | null {
  if (!coupon.active) return 'désactivé';
  if (new Date(coupon.expiresAt).getTime() <= now.getTime()) return 'expiré';
  if (coupon.usedCount >= coupon.maxUses) return 'épuisé';
  return null;
}

/// Les coupons de la boutique : un code a distribuer, qui donne un article.
export function CouponCatalogue({ onError }: CouponCatalogueProps) {
  const [coupons, setCoupons] = useState<AdminCoupon[] | null>(null);
  const [selected, setSelected] = useState<AdminCoupon | null>(null);
  const [writing, setWriting] = useState(false);
  const dirty = useRef(false);

  const load = useCallback(async () => {
    try {
      setCoupons(await api<AdminCoupon[]>('/admin/coupons'));
    } catch (cause) {
      onError(cause);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const leaving = () =>
    !dirty.current ||
    window.confirm('Des modifications ne sont pas enregistrées. Les abandonner ?');

  const open = (coupon: AdminCoupon) => {
    if (coupon.id === selected?.id || !leaving()) return;
    dirty.current = false;
    setWriting(false);
    setSelected(coupon);
  };

  const compose = () => {
    if (!leaving()) return;
    dirty.current = false;
    setSelected(null);
    setWriting(true);
  };

  const now = new Date();

  return (
    <div className="columns">
      <aside className="queue">
        <div className="queue-head">
          <button onClick={compose} className={writing ? 'selected' : ''}>
            + Nouveau coupon
          </button>
        </div>

        {coupons === null && <p className="muted padded">Chargement…</p>}
        {coupons?.length === 0 && <p className="muted padded">Aucun coupon pour l’instant.</p>}

        <ul>
          {coupons?.map((coupon) => {
            const closed = closedReason(coupon, now);
            return (
              <li key={coupon.id}>
                <button
                  className={coupon.id === selected?.id ? 'selected' : ''}
                  onClick={() => open(coupon)}
                >
                  <span className="row">
                    <strong>{coupon.code}</strong>
                    {closed !== null && <span className="kind">{closed}</span>}
                  </span>
                  <span className="muted small">
                    {articleLabels[coupon.item.type]} · {coupon.item.title}
                  </span>
                  <span className="muted small">
                    {coupon.usedCount} / {coupon.maxUses} · jusqu’au {formatDate(coupon.expiresAt)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      {selected === null && !writing ? (
        <section className="detail empty">
          <p className="muted">Choisis un coupon, ou crées-en un.</p>
        </section>
      ) : (
        <CouponEditor
          key={selected?.id ?? 'nouveau'}
          coupon={selected}
          onDirtyChange={(value) => {
            dirty.current = value;
          }}
          onSaved={(coupon) => {
            setWriting(false);
            setSelected(coupon);
            void load();
          }}
          onError={onError}
        />
      )}
    </div>
  );
}
