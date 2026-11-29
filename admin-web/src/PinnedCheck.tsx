interface PinnedCheckProps {
  checked: boolean;
  onChange: (pinned: boolean) => void;
  disabled?: boolean;
  /// Remplace l'explication, quand la case ne peut pas servir.
  hint?: string;
}

/// La case qui met un article a la une : le rayon sur lequel la boutique
/// s'ouvre. Meme case dans chaque editeur, pour un meme sens partout.
export function PinnedCheck({ checked, onChange, disabled = false, hint }: PinnedCheckProps) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <strong>À la une</strong>
        <em>
          {hint ??
            'Coché, il figure sur le rayon où la boutique s’ouvre. Décoché, on le trouve encore dans sa catégorie.'}
        </em>
      </span>
    </label>
  );
}
