import { badRequest } from '../lib/errors.js';

export interface Shelf {
  available: boolean;
  pinned: boolean;
}

/// Ce qu'une demande change a la vente et a la une d'un article.
///
/// La une est le rayon sur lequel la boutique s'ouvre : un article hors vente
/// n'y a rien a faire. Le retirer de la vente le retire donc aussi de la une,
/// et demander la une pour un article qui ne se vend pas est refuse plutot
/// qu'ignore. La base porte la meme regle en contrainte.
export function shelfChange(current: Shelf, input: Partial<Shelf>): Partial<Shelf> {
  const available = input.available ?? current.available;
  if (input.pinned === true && !available) {
    throw badRequest('Un article hors vente ne peut pas etre a la une');
  }

  const pinned = (input.pinned ?? current.pinned) && available;
  return {
    ...(input.available !== undefined ? { available } : {}),
    ...(pinned !== current.pinned || input.pinned !== undefined ? { pinned } : {}),
  };
}

/// Ce qu'on donne a un article neuf, qui n'etait ni en vente ni a la une.
export const newShelf = (input: Shelf): Shelf =>
  ({ available: false, pinned: false, ...shelfChange({ available: false, pinned: false }, input) });
