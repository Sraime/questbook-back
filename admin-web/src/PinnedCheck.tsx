interface PinnedCheckProps {
  checked: boolean;
  onChange: (pinned: boolean) => void;
  /// La case « En vente » du meme article : hors vente, pas de une.
  onSale: boolean;
}

/// La case qui met un article a la une : le rayon sur lequel la boutique
/// s'ouvre. Meme case dans chaque editeur, pour un meme sens partout.
///
/// Un article hors vente n'y a rien a faire, et l'API le refuserait : la case
/// est grisee tant que « En vente » n'est pas cochee, et l'editeur la decoche
/// quand on retire l'article.
export function PinnedCheck({ checked, onChange, onSale }: PinnedCheckProps) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked && onSale}
        disabled={!onSale}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <strong>À la une</strong>
        <em>
          {onSale
            ? 'Coché, il figure sur le rayon où la boutique s’ouvre. Décoché, on le trouve encore dans sa catégorie.'
            : 'Il faut d’abord le mettre en vente : la une ne montre que ce qui se vend.'}
        </em>
      </span>
    </label>
  );
}
