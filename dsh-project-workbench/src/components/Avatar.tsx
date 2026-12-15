interface AvatarProps {
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const TONES = ['neutral', 'success', 'warn', 'error', 'secondary', 'brand'] as const;

function hashName(name: string): number {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return hash;
}

export function Avatar({ name, size = 'md', className = '' }: AvatarProps) {
  const tone = TONES[hashName(name) % TONES.length];
  const initial = name.trim().slice(0, 1) || '·';
  return (
    <span
      className={`htw-avatar htw-avatar-${size} htw-avatar-tone-${tone} ${className}`.trim()}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}
