export interface Admin {
  id: string;
  login: string;
  lastLoginAt: string | null;
}

export interface Party {
  id: string;
  email: string | null;
  displayName: string | null;
}

export type Resolution = 'dismissed' | 'warned' | 'suspended' | 'deleted';

export interface ReportSummary {
  id: string;
  status: 'open' | 'resolved';
  contentType: string;
  contentId: string;
  reason: string;
  createdAt: string;
  reportedUser: Party;
  resolution: Resolution | null;
  resolvedAt: string | null;
}

export interface ReportDetail extends ReportSummary {
  snapshot: Record<string, string>;
  reporter: Party;
  resolutionNote: string | null;
  resolvedBy: string | null;
  otherReportsOnSameUser: ReportSummary[];
}

export interface ReportPage {
  items: ReportSummary[];
  total: number;
}

/// Une ligne de la liste des comptes. `suspended` dit si la mesure court
/// encore : une suspension datee s'eteint d'elle-meme, et `suspendedAt`
/// reste pose apres l'echeance.
export interface UserSummary {
  id: string;
  email: string | null;
  displayName: string | null;
  createdAt: string;
  suspended: boolean;
  suspendedAt: string | null;
  suspendedUntil: string | null;
  suspensionReason: string | null;
  openReports: number;
}

export interface UserPage {
  items: UserSummary[];
  total: number;
  page: number;
  limit: number;
}

/// Les trente derniers jours, jour par jour : les inscrits du jour et le
/// total au soir.
export interface UserGrowth {
  days: Array<{ date: string; added: number; total: number }>;
  total: number;
  added: number;
}

/// La fiche complete d'un compte, telle que `GET /admin/users/:id/file` la
/// rend. `sessions.items` n'en montre que les plus recentes.
export interface UserFile extends UserDetail {
  scenarios: Array<{ id: string; title: string; source: string; grantedAt: string }>;
  tables: Array<{ id: string; title: string; role: string; members: number; joinedAt: string }>;
  sessions: {
    total: number;
    items: Array<{
      id: string;
      title: string;
      startsAt: string;
      status: string;
      tableId: string;
      tableTitle: string;
      gameMaster: boolean;
      attendance: string | null;
    }>;
  };
  investigators: Array<{
    id: string;
    name: string;
    occupation: string | null;
    systemId: string;
    updatedAt: string;
  }>;
  assets: Array<{ itemId: string; title: string; source: string; acquiredAt: string }>;
  reports: Array<{
    id: string;
    status: 'open' | 'resolved';
    contentType: string;
    reason: string;
    resolution: Resolution | null;
    createdAt: string;
  }>;
}

export interface ScenarioSummary {
  id: string;
  title: string;
  description: string;
  grantOnSignup: boolean;
  npcs: number;
  clues: number;
  owners: number;
  updatedAt: string;
}

export interface ScenarioNpc {
  id: string;
  name: string;
  description: string;
  /// Le pion que la seance lui donne d'office : `asset:<cle>` ou
  /// `socle:<couleur>`.
  token: string | null;
}

export interface ScenarioClue {
  id: string;
  title: string;
  contentMarkdown: string;
  /// Combien de joueurs l'ont deja recu. Retirer l'indice effacerait ces
  /// distributions, et l'ecran le dit avant qu'on le fasse.
  sharedWith: number;
}

export interface ScenarioDetail {
  id: string;
  title: string;
  description: string;
  context: string;
  rundownMarkdown: string;
  minRecommendedPlayers: number;
  maxRecommendedPlayers: number;
  averageDurationMinutes: number;
  grantOnSignup: boolean;
  createdAt: string;
  updatedAt: string;
  npcs: ScenarioNpc[];
  clues: ScenarioClue[];
  owners: number;
  sessions: number;
  shopItems: number;
  /// L'article qui la vend : en vente, a quel prix, a la une.
  available: boolean;
  priceCents: number;
  pinned: boolean;
}

export interface ScenarioOwner {
  userId: string;
  email: string | null;
  displayName: string | null;
  /// `grant` pour un don ou le cadeau de bienvenue, `purchase` pour un achat.
  source: string;
  grantedAt: string;
}

/// `total` compte tous les detenteurs, `owners` n'en montre que les derniers
/// arrives : une aventure offerte a l'inscription appartient a toute la base.
export interface ScenarioOwners {
  total: number;
  owners: ScenarioOwner[];
}

export type AssetKind = 'character' | 'environment' | 'effect' | 'map';

/// Un article `asset` de la boutique et le pion ou la carte qu'il vend.
/// `hosted` est faux pour ceux qu'embarque l'app : ils n'ont ici ni nature ni
/// image.
export interface AdminAsset {
  itemId: string;
  key: string;
  title: string;
  description: string;
  kind: AssetKind | null;
  hosted: boolean;
  imageHash: string | null;
  width: number | null;
  height: number | null;
  available: boolean;
  pinned: boolean;
  owners: number;
  updatedAt: string;
}

/// Ce qu'un bundle donne : un article `asset` ou un scenario. `available`
/// dit s'il se vend aussi seul, ce que le bundle ne demande pas.
export interface AdminBundleEntry {
  kind: 'asset' | 'scenario';
  id: string;
  title: string;
  available: boolean;
}

export interface AdminBundle {
  itemId: string;
  title: string;
  description: string;
  priceCents: number;
  available: boolean;
  pinned: boolean;
  imageHash: string | null;
  owners: number;
  contents: AdminBundleEntry[];
  updatedAt: string;
}

/// Un article de la boutique, tel qu'un coupon le designe.
export interface CouponArticle {
  id: string;
  title: string;
  type: 'asset' | 'scenario' | 'bundle';
  available: boolean;
}

export interface AdminCoupon {
  id: string;
  code: string;
  item: CouponArticle;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  active: boolean;
  createdAt: string;
}

export interface UserDetail {
  id: string;
  email: string | null;
  displayName: string | null;
  createdAt: string;
  suspended: boolean;
  suspendedAt: string | null;
  suspendedUntil: string | null;
  suspensionReason: string | null;
  ownedTables: number;
  characters: number;
  openReports: number;
}
