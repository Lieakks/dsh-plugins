import { useMemo } from 'react';
import { STAKEHOLDER_STANCE_LABELS } from '../constants';
import type { Stakeholder } from '../types';

interface StakeholderMapProps {
  stakeholders: Stakeholder[];
  onSelect?: (stakeholder: Stakeholder) => void;
}

const WIDTH = 700;
const HEIGHT = 440;
const PAD = { left: 62, right: 22, top: 36, bottom: 58 };
const PLOT_WIDTH = WIDTH - PAD.left - PAD.right;
const PLOT_HEIGHT = HEIGHT - PAD.top - PAD.bottom;
const INSET_X = PLOT_WIDTH * 0.075;
const INSET_Y = PLOT_HEIGHT * 0.075;

function xFor(interest: number): number {
  return PAD.left + INSET_X + ((interest - 1) / 4) * (PLOT_WIDTH - INSET_X * 2);
}

function yFor(influence: number): number {
  return PAD.top + PLOT_HEIGHT - INSET_Y - ((influence - 1) / 4) * (PLOT_HEIGHT - INSET_Y * 2);
}

interface PositionedStakeholder {
  person: Stakeholder;
  x: number;
  y: number;
}

export function StakeholderMap({ stakeholders, onSelect }: StakeholderMapProps) {
  // High means 4–5 on the 1–5 scales, so the quadrant split falls between 3 and 4.
  const midX = (xFor(3) + xFor(4)) / 2;
  const midY = (yFor(3) + yFor(4)) / 2;

  const points = useMemo<PositionedStakeholder[]>(() => {
    const groups = new Map<string, Stakeholder[]>();
    for (const person of stakeholders) {
      const key = `${person.influence}-${person.interest}`;
      const group = groups.get(key) ?? [];
      group.push(person);
      groups.set(key, group);
    }
    const positioned: PositionedStakeholder[] = [];
    for (const [, group] of groups) {
      group.forEach((person, index) => {
        let dx = 0;
        let dy = 0;
        if (group.length > 1) {
          const angle = (index / group.length) * Math.PI * 2 - Math.PI / 2;
          const radius = group.length > 4 ? 25 : 19;
          dx = Math.cos(angle) * radius;
          dy = Math.sin(angle) * radius;
        }
        positioned.push({ person, x: xFor(person.interest) + dx, y: yFor(person.influence) + dy });
      });
    }
    return positioned;
  }, [stakeholders]);

  return (
    <div className="htw-stakeholder-map-scroll">
      <svg
        className="htw-stakeholder-map"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="group"
        aria-label="周边关系地图：横轴为关注度，纵轴为影响力，圆点颜色代表立场，点击可编辑关系记录"
      >
        <rect
          x={PAD.left}
          y={PAD.top}
          width={midX - PAD.left}
          height={midY - PAD.top}
          className="htw-map-quadrant-fill"
        />
        <rect
          x={midX}
          y={midY}
          width={WIDTH - PAD.right - midX}
          height={PAD.top + PLOT_HEIGHT - midY}
          className="htw-map-quadrant-fill"
        />
        <rect
          x={PAD.left}
          y={PAD.top}
          width={PLOT_WIDTH}
          height={PLOT_HEIGHT}
          className="htw-map-frame"
        />
        <line x1={midX} y1={PAD.top} x2={midX} y2={PAD.top + PLOT_HEIGHT} className="htw-map-quadrant-line" />
        <line x1={PAD.left} y1={midY} x2={WIDTH - PAD.right} y2={midY} className="htw-map-quadrant-line" />

        {[1, 2, 3, 4, 5].map((value) => (
          <g key={`x-${value}`}>
            <line
              x1={xFor(value)}
              y1={PAD.top}
              x2={xFor(value)}
              y2={PAD.top + PLOT_HEIGHT}
              className="htw-map-grid-line"
            />
            <text x={xFor(value)} y={PAD.top + PLOT_HEIGHT + 22} textAnchor="middle" className="htw-map-axis-text">
              {value}
            </text>
          </g>
        ))}
        {[1, 2, 3, 4, 5].map((value) => (
          <g key={`y-${value}`}>
            <line
              x1={PAD.left}
              y1={yFor(value)}
              x2={WIDTH - PAD.right}
              y2={yFor(value)}
              className="htw-map-grid-line"
            />
            <text x={PAD.left - 14} y={yFor(value) + 4} textAnchor="end" className="htw-map-axis-text">
              {value}
            </text>
          </g>
        ))}

        <text x={PAD.left} y={PAD.top - 14} className="htw-map-axis-title">
          影响力 ↑
        </text>
        <text x={WIDTH - PAD.right} y={HEIGHT - 10} textAnchor="end" className="htw-map-axis-title">
          关注度 →
        </text>

        {points.length === 0 ? (
          <text x={WIDTH / 2} y={PAD.top + PLOT_HEIGHT / 2} textAnchor="middle" className="htw-map-empty-text">
            还没有记录周边角色
          </text>
        ) : null}

        {points.map(({ person, x, y }) => (
          <g
            key={person.id}
            className={`htw-stakeholder-point htw-stance-${person.stance} ${onSelect ? 'htw-is-clickable' : ''}`}
            transform={`translate(${x} ${y})`}
            role={onSelect ? 'button' : undefined}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={
              onSelect
                ? `${person.name}，${person.role || '周边角色'}，影响力 ${person.influence}，关注度 ${person.interest}，立场${STAKEHOLDER_STANCE_LABELS[person.stance]}，点击编辑`
                : `${person.name}，影响力 ${person.influence}，关注度 ${person.interest}`
            }
            onClick={onSelect ? () => onSelect(person) : undefined}
            onKeyDown={
              onSelect
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelect(person);
                    }
                  }
                : undefined
            }
          >
            <title>
              {`${person.name} · ${person.role || '周边角色'}${person.organization ? ` / ${person.organization}` : ''}\n影响力 ${person.influence} · 关注度 ${person.interest} · ${STAKEHOLDER_STANCE_LABELS[person.stance]}`}
            </title>
            <circle r="16" className="htw-stakeholder-point-halo" />
            <circle r="13.5" className="htw-stakeholder-point-dot" />
            <text textAnchor="middle" y="4.6" className="htw-stakeholder-point-initial">
              {person.name.trim().slice(0, 1) || '·'}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export function StanceLegend() {
  return (
    <div className="htw-stance-legend" aria-label="立场图例">
      {(['supportive', 'neutral', 'resistant', 'unknown'] as const).map((stance) => (
        <span key={stance} className="htw-stance-legend-item">
          <i className={`htw-stance-swatch htw-stance-${stance}`} aria-hidden="true" />
          {STAKEHOLDER_STANCE_LABELS[stance]}
        </span>
      ))}
    </div>
  );
}

const QUADRANT_GUIDE = [
  { title: '重点维护', hint: '高影响 · 高关注' },
  { title: '保持满意', hint: '高影响 · 低关注' },
  { title: '及时同步', hint: '低影响 · 高关注' },
  { title: '定期观察', hint: '低影响 · 低关注' },
] as const;

export function StakeholderQuadrantGuide() {
  return (
    <div className="htw-map-quadrant-guide" aria-label="关系地图象限说明">
      {QUADRANT_GUIDE.map((quadrant) => (
        <span key={quadrant.title} className="htw-map-quadrant-chip">
          <strong>{quadrant.title}</strong>
          <small>{quadrant.hint}</small>
        </span>
      ))}
    </div>
  );
}
