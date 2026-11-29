import { useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import { age, contentLabel, formatDate, partyLabel, resolutionLabel } from './format';
import { UserPanel } from './UserPanel';
import type { UserFile } from './types';

interface UserFileViewProps {
  userId: string;
  onBack: () => void;
  onOpenReport: (id: string) => void;
  onError: (cause: unknown) => void;
}

const sourceLabels: Record<string, string> = {
  grant: 'offert',
  purchase: 'acheté',
};

const attendanceLabels: Record<string, string> = {
  yes: 'vient',
  no: 'ne vient pas',
};

const sessionStatusLabels: Record<string, string> = {
  cancelled: 'annulée',
};

/// Une liste de la fiche, avec son compte dans le titre et une phrase quand
/// elle est vide : une section qui disparaitrait laisserait croire qu'on a
/// oublie de la charger.
function Section({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count: number;
  empty: string;
  children: ReactNode;
}) {
  return (
    <div className="block">
      <h3>
        {title} <span className="muted">· {count}</span>
      </h3>
      {count === 0 ? <p className="muted">{empty}</p> : <ul className="others">{children}</ul>}
    </div>
  );
}

/// Tout ce que le compte a dans le jeu, et ce qu'on lui reproche.
///
/// La suspension et la fermeture sont celles de la file des signalements, le
/// meme panneau : un geste qui changerait selon l'ecran d'ou on le fait
/// serait un geste qu'on apprend deux fois.
export function UserFileView({ userId, onBack, onOpenReport, onError }: UserFileViewProps) {
  const [file, setFile] = useState<UserFile | null>(null);

  useEffect(() => {
    let current = true;
    setFile(null);
    api<UserFile>(`/admin/users/${userId}/file`)
      .then((loaded) => {
        if (current) setFile(loaded);
      })
      .catch(onError);
    return () => {
      current = false;
    };
  }, [userId, onError]);

  return (
    <section className="users">
      <div className="file-head">
        <button className="link" onClick={onBack}>
          ← Tous les comptes
        </button>
        {file !== null && <h2>{partyLabel(file)}</h2>}
      </div>

      {file === null ? (
        <p className="muted padded">Chargement…</p>
      ) : (
        <div className="file">
          <div>
            <UserPanel userId={userId} onError={onError} onClosed={onBack} title="Le compte" />

            <Section
              title="Signalements contre lui"
              count={file.reports.length}
              empty="Personne ne l’a signalé."
            >
              {file.reports.map((report) => (
                <li key={report.id}>
                  <button className="report-link" onClick={() => onOpenReport(report.id)}>
                    <span className="row">
                      <span className="kind">{contentLabel(report.contentType)}</span>
                      <span className="age">{age(report.createdAt).label}</span>
                    </span>
                    <span className="reason">{report.reason}</span>
                    <span className={report.status === 'open' ? 'verdict open' : 'verdict'}>
                      {report.status === 'open' ? 'À examiner' : resolutionLabel(report.resolution)}
                    </span>
                  </button>
                </li>
              ))}
            </Section>
          </div>

          <div>
            <Section title="Tables" count={file.tables.length} empty="Aucune table.">
              {file.tables.map((table) => (
                <li key={table.id} className="line">
                  <span>
                    <strong>{table.title}</strong>
                    <em>
                      {table.role === 'gm' ? 'meneur' : 'joueur'} · {table.members} membre
                      {table.members > 1 ? 's' : ''}
                    </em>
                  </span>
                  <span className="muted small-date">depuis le {formatDate(table.joinedAt)}</span>
                </li>
              ))}
            </Section>

            <Section
              title="Séances"
              count={file.sessions.total}
              empty="Aucune séance sur ses tables."
            >
              {file.sessions.items.map((session) => (
                <li key={session.id} className="line">
                  <span>
                    <strong>{session.title}</strong>
                    <em>
                      {session.tableTitle} ·{' '}
                      {session.gameMaster
                        ? 'il la mène'
                        : session.attendance === null
                          ? 'pas de réponse'
                          : (attendanceLabels[session.attendance] ?? session.attendance)}
                      {sessionStatusLabels[session.status] && ` · ${sessionStatusLabels[session.status]}`}
                    </em>
                  </span>
                  <span className="muted small-date">{formatDate(session.startsAt)}</span>
                </li>
              ))}
              {file.sessions.total > file.sessions.items.length && (
                <li className="muted">
                  Et {file.sessions.total - file.sessions.items.length} plus anciennes.
                </li>
              )}
            </Section>

            <Section
              title="Investigateurs"
              count={file.investigators.length}
              empty="Aucun investigateur."
            >
              {file.investigators.map((investigator) => (
                <li key={investigator.id} className="line">
                  <span>
                    <strong>{investigator.name}</strong>
                    <em>{investigator.occupation ?? 'sans profession'}</em>
                  </span>
                  <span className="muted small-date">
                    modifié le {formatDate(investigator.updatedAt)}
                  </span>
                </li>
              ))}
            </Section>

            <Section title="Scénarios" count={file.scenarios.length} empty="Aucun scénario.">
              {file.scenarios.map((scenario) => (
                <li key={scenario.id} className="line">
                  <span>
                    <strong>{scenario.title}</strong>
                    <em>{sourceLabels[scenario.source] ?? scenario.source}</em>
                  </span>
                  <span className="muted small-date">{formatDate(scenario.grantedAt)}</span>
                </li>
              ))}
            </Section>

            <Section title="Assets" count={file.assets.length} empty="Aucun asset.">
              {file.assets.map((asset) => (
                <li key={asset.itemId} className="line">
                  <span>
                    <strong>{asset.title}</strong>
                    <em>{sourceLabels[asset.source] ?? asset.source}</em>
                  </span>
                  <span className="muted small-date">{formatDate(asset.acquiredAt)}</span>
                </li>
              ))}
            </Section>
          </div>
        </div>
      )}
    </section>
  );
}
