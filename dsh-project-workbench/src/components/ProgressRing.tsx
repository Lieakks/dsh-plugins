import { clamp } from '../lib/format';

interface ProgressRingProps {
  value: number;
  size?: number;
}

export function ProgressRing({ value, size = 188 }: ProgressRingProps) {
  const safeValue = Math.round(clamp(value, 0, 100));
  const radius = 72;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - safeValue / 100);
  const markerAngle = (safeValue / 100) * 2 * Math.PI - Math.PI / 2;
  const markerX = 100 + Math.cos(markerAngle) * radius;
  const markerY = 100 + Math.sin(markerAngle) * radius;

  return (
    <div
      className="htw-progress-ring"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`综合进度 ${safeValue}%`}
    >
      <svg viewBox="0 0 200 200" aria-hidden="true">
        {Array.from({ length: 60 }, (_, index) => {
          const angle = (index / 60) * 2 * Math.PI - Math.PI / 2;
          const major = index % 5 === 0;
          const inner = major ? 91 : 93.5;
          const outer = 96;
          return (
            <line
              key={index}
              x1={100 + Math.cos(angle) * inner}
              y1={100 + Math.sin(angle) * inner}
              x2={100 + Math.cos(angle) * outer}
              y2={100 + Math.sin(angle) * outer}
              className={`htw-ring-tick ${major ? 'htw-is-major' : ''}`}
            />
          );
        })}
        <circle cx="100" cy="100" r={radius} className="htw-ring-track" />
        <circle
          cx="100"
          cy="100"
          r={radius}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 100 100)"
          className="htw-ring-progress"
        />
        {safeValue > 0 && safeValue < 100 ? (
          <circle cx={markerX} cy={markerY} r="4.2" className="htw-ring-marker" />
        ) : null}
      </svg>
      <div className="htw-progress-ring-center" aria-hidden="true">
        <strong>
          {safeValue}
          <small>%</small>
        </strong>
        <span>完成度</span>
      </div>
    </div>
  );
}
