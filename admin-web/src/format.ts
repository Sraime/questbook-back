const dateTime = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export const formatDate = (iso: string | null): string =>
  iso === null ? '—' : dateTime.format(new Date(iso));

/// Un prix saisi en euros, virgule ou point, en centimes. `null` s'il ne se
/// lit pas.
export const toCents = (price: string): number | null => {
  const value = Number(price.replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
};

/// L'age d'un dossier, en clair.
///
/// Les conditions d'utilisation annoncent un examen sous vingt-quatre heures.
/// Une date ISO ne dit pas si on est en retard ; « il y a 31 h » le dit d'un
/// coup d'oeil, et c'est la seule chose qu'on veut savoir en parcourant la
/// file.
export function age(iso: string, now: Date = new Date()): { label: string; late: boolean } {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);

  if (minutes < 60) {
    return { label: `il y a ${Math.max(minutes, 0)} min`, late: false };
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return { label: `il y a ${hours} h`, late: hours >= 24 };
  }

  return { label: `il y a ${Math.floor(hours / 24)} j`, late: true };
}

/// Ce qu'il reste a courir, et s'il faut y regarder.
///
/// Une suspension sans terme ne s'eteint pas toute seule : personne ne la
/// reverra jamais si cet ecran ne la signale pas, et elle deviendrait une
/// exclusion definitive par oubli plutot que par decision. D'ou `watch`.
export function remaining(
  until: string | null,
  now: Date = new Date(),
): { label: string; watch: boolean } {
  if (until === null) {
    return { label: 'Indéfiniment', watch: true };
  }

  const hours = Math.floor((new Date(until).getTime() - now.getTime()) / 3_600_000);

  if (hours < 1) {
    return { label: 'Se termine dans moins d’une heure', watch: false };
  }

  if (hours < 48) {
    return { label: `Encore ${hours} h`, watch: false };
  }

  return { label: `Encore ${Math.floor(hours / 24)} j`, watch: false };
}

const contentLabels: Record<string, string> = {
  user: 'Un joueur',
  table: 'Une table',
  session: 'Une séance',
  investigator: 'Un investigateur',
};

export const contentLabel = (contentType: string): string =>
  contentLabels[contentType] ?? contentType;

const resolutionLabels: Record<string, string> = {
  dismissed: 'Classé sans suite',
  warned: 'Averti',
  suspended: 'Compte suspendu',
  deleted: 'Compte fermé',
};

export const resolutionLabel = (resolution: string | null): string =>
  resolution === null ? '—' : (resolutionLabels[resolution] ?? resolution);

/// Un compte Apple peut n'avoir aucune adresse : il ne reste alors que le
/// pseudo, voire rien.
export const partyLabel = (party: { email: string | null; displayName: string | null }): string =>
  [party.displayName, party.email].filter((part) => part !== null).join(' · ') ||
  '(sans pseudo ni adresse)';
