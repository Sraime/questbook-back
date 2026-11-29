interface PinnedCheckProps {
  checked: boolean;
  onChange: (pinned: boolean) => void;
}

/// La case qui met un article a la une : le rayon sur lequel la boutique
/// s'ouvre. Meme case dans chaque editeur, pour un meme sens partout.
export function PinnedCheck({ checked, onChange }: PinnedCheckProps) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <strong>À la une</strong>
        <em>
          Coché, il figure sur le rayon où la boutique s’ouvre. Décoché, on le trouve encore
          dans sa catégorie.
        </em>
      </span>
    </label>
  );
}
