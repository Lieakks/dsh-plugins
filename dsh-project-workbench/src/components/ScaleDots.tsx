interface ScaleDotsProps {
  value: number;
  max?: number;
  tone?: 'forest' | 'amber' | 'sky' | 'coral';
  label?: string;
}

export function ScaleDots({ value, max = 5, tone = 'forest', label }: ScaleDotsProps) {
  return (
    <span
      className={`htw-scale-dots htw-scale-dots-${tone}`}
      role="img"
      aria-label={label ?? `${value} / ${max}`}
    >
      {Array.from({ length: max }, (_, index) => (
        <i key={index} className={index < value ? 'htw-is-filled' : ''} />
      ))}
    </span>
  );
}
