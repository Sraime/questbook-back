import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { formatDate, remaining } from './format';
import { GrowthChart } from './GrowthChart';
import { UserFileView } from './UserFileView';
import type { UserGrowth, UserPage } from './types';

interface UsersViewProps {
  onError: (cause: unknown) => void;
  onOpenReport: (id: string) => void;
}

const PAGE_SIZE = 25;

/// Les comptes : combien, qui, et ce qu'on leur reproche.
///
/// Les suspendus n'ont plus de vue a eux : ce sont des comptes comme les
/// autres, qu'un filtre isole. Leur ordre reste celui qui dit quoi faire —
/// les mesures sans terme d'abord, seules a attendre une decision.
export function UsersView({ onError, onOpenReport }: UsersViewProps) {
  const [growth, setGrowth] = useState<UserGrowth | null>(null);
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [suspendedOnly, setSuspendedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [users, setUsers] = useState<UserPage | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  // Une requete par frappe ferait clignoter la liste ; un quart de seconde
  // de silence suffit a savoir qu'on a fini d'ecrire.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(typed.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (search) params.set('q', search);
    if (suspendedOnly) params.set('suspended', 'true');
    try {
      setUsers(await api<UserPage>(`/admin/users?${params}`));
    } catch (cause) {
      onError(cause);
    }
  }, [page, search, suspendedOnly, onError]);

  useEffect(() => {
    if (selected === null) void load();
  }, [load, selected]);

  useEffect(() => {
    api<UserGrowth>('/admin/users/growth').then(setGrowth).catch(onError);
  }, [onError]);

  if (selected !== null) {
    return (
      <UserFileView
        userId={selected}
        onBack={() => setSelected(null)}
        onOpenReport={onOpenReport}
        onError={onError}
      />
    );
  }

  const pages = users === null ? 1 : Math.max(1, Math.ceil(users.total / users.limit));

  return (
    <section className="users">
      <div className="block dashboard">
        <h3>Les comptes, ces trente derniers jours</h3>
        {growth === null ? (
          <p className="muted">Chargement…</p>
        ) : (
          <>
            <p className="headline">
              <strong>{growth.total}</strong> compte{growth.total > 1 ? 's' : ''}
              <span className="muted">
                {' '}
                · {growth.added > 0 ? `+${growth.added}` : 'aucun'} inscrit
                {growth.added > 1 ? 's' : ''} sur la période
              </span>
            </p>
            <GrowthChart growth={growth} />
            <p className="muted small">
              Un compte fermé disparaît de toute la courbe : elle ne garde pas d’historique.
            </p>
          </>
        )}
      </div>

      <div className="toolbar">
        <input
          type="search"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          placeholder="Chercher un pseudo ou une adresse"
          aria-label="Chercher un compte"
        />
        <label className="filter">
          <input
            type="checkbox"
            checked={suspendedOnly}
            onChange={(event) => {
              setSuspendedOnly(event.target.checked);
              setPage(1);
            }}
          />
          Suspendus seulement
        </label>
      </div>

      {users === null && <p className="muted padded">Chargement…</p>}
      {users?.items.length === 0 && (
        <p className="muted padded">
          {suspendedOnly ? 'Aucun compte suspendu.' : 'Aucun compte ne correspond.'}
        </p>
      )}

      {users !== null && users.items.length > 0 && (
        <table className="user-table">
          <thead>
            <tr>
              <th>Pseudo</th>
              <th>Adresse</th>
              <th>Inscrit le</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {users.items.map((user) => {
              const term = remaining(user.suspendedUntil);
              return (
                <tr key={user.id} onClick={() => setSelected(user.id)} tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') setSelected(user.id);
                  }}
                >
                  <td>{user.displayName ?? <span className="muted">(sans pseudo)</span>}</td>
                  <td>{user.email ?? <span className="muted">(compte Apple sans adresse)</span>}</td>
                  <td className="nowrap">{formatDate(user.createdAt)}</td>
                  <td>
                    {user.suspended && (
                      <span className={term.watch ? 'tag alert watch' : 'tag alert'}>
                        Suspendu · {term.label}
                      </span>
                    )}
                    {user.openReports > 0 && (
                      <span className="tag warn">
                        {user.openReports} dossier{user.openReports > 1 ? 's' : ''} ouvert
                        {user.openReports > 1 ? 's' : ''}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {users !== null && users.total > 0 && (
        <div className="pager">
          <button onClick={() => setPage(page - 1)} disabled={page <= 1}>
            Précédente
          </button>
          <span className="muted">
            Page {page} sur {pages} · {users.total} compte{users.total > 1 ? 's' : ''}
          </span>
          <button onClick={() => setPage(page + 1)} disabled={page >= pages}>
            Suivante
          </button>
        </div>
      )}
    </section>
  );
}
