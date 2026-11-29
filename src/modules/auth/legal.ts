/// Les versions en vigueur des deux textes qu'un compte accepte : la date
/// d'entree en vigueur que chaque page affiche sous son titre.
///
/// **Publier une nouvelle version, c'est changer les deux a la fois** : la
/// date de la page dans `web/`, et celle-ci. Un test refuse qu'elles
/// divergent. Des le deploiement, chaque compte qui avait accepte l'ancienne
/// version voit `termsAcceptedAt` revenir a nul, et l'app lui redemande son
/// accord a l'ouverture suivante.
///
/// Une faute corrigee ne merite pas de nouvelle version : redemander l'accord
/// a tout le monde pour une virgule userait le geste.
export const legalVersions = {
  terms: '2026-11-30',
  privacy: '2026-11-30',
} as const;

export type LegalDocument = keyof typeof legalVersions;

/// Les textes dont le compte n'a pas accepte la version en vigueur. Tous,
/// pour un compte qui n'a jamais rien accepte.
export function pendingLegal(user: {
  termsVersion: string | null;
  privacyVersion: string | null;
}): LegalDocument[] {
  return [
    ...(user.termsVersion === legalVersions.terms ? [] : (['terms'] as const)),
    ...(user.privacyVersion === legalVersions.privacy ? [] : (['privacy'] as const)),
  ];
}
