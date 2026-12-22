import {
  IMPACT_LABELS,
  PROBABILITY_LABELS,
  RISK_LEVEL_LABELS,
} from '../constants';
import { riskLevelForScore, riskScore } from '../lib/project';
import type { Risk } from '../types';

export interface RiskMatrixCell {
  probability: number;
  impact: number;
}

interface RiskMatrixProps {
  risks: Risk[];
  selectedCell?: RiskMatrixCell | null;
  onSelectCell?: (cell: RiskMatrixCell | null) => void;
}

export function RiskMatrix({ risks, selectedCell = null, onSelectCell }: RiskMatrixProps) {
  const active = risks.filter((risk) => risk.status !== 'closed');
  const probabilities = [1, 2, 3, 4, 5];
  const impacts = [5, 4, 3, 2, 1];

  return (
    <div className="htw-risk-matrix-scroll">
      <table className="htw-risk-matrix">
        <caption className="htw-sr-only">
          风险矩阵：行表示影响程度，列表示发生概率，括号内为未关闭风险数量
        </caption>
        <thead>
          <tr>
            <th scope="col" className="htw-matrix-corner">
              影响 / 概率
            </th>
            {probabilities.map((probability) => (
              <th scope="col" key={probability}>
                <span className="htw-matrix-tick">{probability}</span>
                <span className="htw-matrix-tick-label">{PROBABILITY_LABELS[probability]}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {impacts.map((impact) => (
            <tr key={impact}>
              <th scope="row">
                <span className="htw-matrix-tick">{impact}</span>
                <span className="htw-matrix-tick-label">{IMPACT_LABELS[impact]}</span>
              </th>
              {probabilities.map((probability) => {
                const score = impact * probability;
                const level = riskLevelForScore(score);
                const cellRisks = active.filter(
                  (risk) => risk.impact === impact && risk.probability === probability,
                );
                const isSelected =
                  selectedCell?.probability === probability && selectedCell?.impact === impact;
                const label = `影响${impact}、概率${probability}：风险值 ${score}（${RISK_LEVEL_LABELS[level]}）${
                  cellRisks.length > 0
                    ? `，包含 ${cellRisks.map((risk) => `${risk.title}（${riskScore(risk)}）`).join('、')}`
                    : '，暂无风险'
                }${onSelectCell ? '。点击筛选' : ''}`;
                return (
                  <td
                    key={probability}
                    className={`htw-matrix-cell htw-matrix-${level}${
                      cellRisks.length > 0 ? ' htw-has-risk' : ''
                    }${isSelected ? ' htw-is-selected' : ''}`}
                  >
                    {onSelectCell ? (
                      <button
                        type="button"
                        className="htw-matrix-btn"
                        aria-pressed={isSelected}
                        title={label}
                        aria-label={label}
                        onClick={() =>
                          onSelectCell(isSelected ? null : { probability, impact })
                        }
                      >
                        <span className="htw-matrix-score">{score}</span>
                        {cellRisks.length > 0 ? (
                          <span className="htw-matrix-count">{cellRisks.length}</span>
                        ) : null}
                      </button>
                    ) : (
                      <div title={label} aria-label={label}>
                        <span className="htw-matrix-score">{score}</span>
                        {cellRisks.length > 0 ? (
                          <span className="htw-matrix-count">{cellRisks.length}</span>
                        ) : null}
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RiskLevelLegend() {
  return (
    <div className="htw-risk-legend" aria-label="风险等级图例">
      {(['low', 'medium', 'high', 'critical'] as const).map((level) => (
        <span key={level} className="htw-risk-legend-item">
          <i className={`htw-matrix-swatch htw-matrix-${level}`} aria-hidden="true" />
          {RISK_LEVEL_LABELS[level]}
        </span>
      ))}
    </div>
  );
}
