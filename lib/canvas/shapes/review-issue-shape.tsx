'use client';

import {
  BaseBoxShapeUtil,
  HTMLContainer,
  T,
  type RecordProps,
  type TLBaseShape,
} from 'tldraw';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import {
  DECISION_STATUS_LABELS,
  type AgentRole,
  type DecisionStatus,
} from '@/lib/types/review';

export type ReviewIssueShape = TLBaseShape<
  'review-issue',
  {
    w: number;
    h: number;
    /** For role_group: "group:<assetId>:<role>"; for consolidated: consolidated_id; legacy: issue_id */
    issueId: string;
    assetId: string;
    agentRole: string;
    decisionStatus: string;
    certaintyLabel: string;
    label: string;
    overlapIndex: number;
    /** 'role_group' | 'consolidated' | 'single' */
    cardMode: string;
    subtitle: string;
    metaBadge: string;
    /** Comma-separated roles for multi-agent consolidated cards, e.g. "structure,manufacturing" */
    relatedRoles: string;
  }
>;

function getRoleColor(role: string): string {
  if (role in SPECIALIST_AGENTS) {
    return SPECIALIST_AGENTS[role as AgentRole].badgeColor;
  }
  return '#2563eb';
}

function getDecisionLabel(status: string): string {
  if (status in DECISION_STATUS_LABELS) {
    return DECISION_STATUS_LABELS[status as DecisionStatus];
  }
  return status || '待确认';
}

function getDecisionAccent(status: string): { bg: string; text: string } {
  switch (status) {
    case 'accepted':
      return { bg: '#dcfce7', text: '#166534' };
    case 'modified':
      return { bg: '#dbeafe', text: '#1e40af' };
    case 'rejected':
      return { bg: '#fee2e2', text: '#991b1b' };
    case 'deferred':
      return { bg: '#fef3c7', text: '#92400e' };
    default:
      return { bg: '#f1f5f9', text: '#475569' };
  }
}

/**
 * Unified right-side annotation card placed beside each design image (never covering the bag).
 * Supports both:
 *  - Mode 1 ('role_group'): 4 clean specialist summary cards per image
 *  - Mode 2 ('consolidated'): deduplicated core topic cards with multi-agent dots & conflict badges
 */
export class ReviewIssueShapeUtil extends BaseBoxShapeUtil<ReviewIssueShape> {
  static override type = 'review-issue' as const;

  static override props: RecordProps<ReviewIssueShape> = {
    w: T.number,
    h: T.number,
    issueId: T.string,
    assetId: T.string,
    agentRole: T.string,
    decisionStatus: T.string,
    certaintyLabel: T.string,
    label: T.string,
    overlapIndex: T.number,
    cardMode: T.string,
    subtitle: T.string,
    metaBadge: T.string,
    relatedRoles: T.string,
  };

  override getDefaultProps(): ReviewIssueShape['props'] {
    return {
      w: 268,
      h: 72,
      issueId: '',
      assetId: '',
      agentRole: 'structure',
      decisionStatus: 'pending',
      certaintyLabel: 'needs_verification',
      label: '结构 Agent',
      overlapIndex: 0,
      cardMode: 'role_group',
      subtitle: '',
      metaBadge: '',
      relatedRoles: '',
    };
  }

  override component(shape: ReviewIssueShape) {
    const primaryColor = getRoleColor(shape.props.agentRole);

    // Enclosing multi-image collaborative review frame: circles all reviewed images together;
    // clicking ANY area of the frame or its top header opens the unified multi-image review drawer!
    if (shape.props.cardMode === 'comparison_frame') {
      const roles = shape.props.relatedRoles
        ? shape.props.relatedRoles.split(',').filter(Boolean)
        : ['structure', 'manufacturing', 'market', 'experience'];
      return (
        <HTMLContainer
          id={shape.id}
          style={{
            width: shape.props.w,
            height: shape.props.h,
            pointerEvents: 'all',
            overflow: 'visible',
          }}
        >
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: '100%',
              borderRadius: 18,
              border: '2.5px solid #059669',
              backgroundColor: 'rgba(16, 185, 129, 0.045)',
              boxShadow: '0 6px 24px rgba(5, 150, 105, 0.10)',
              boxSizing: 'border-box',
              cursor: 'pointer',
            }}
          >
            {/* Top Header Pill */}
            <div
              style={{
                position: 'absolute',
                top: -40,
                left: 0,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 14px',
                borderRadius: 999,
                backgroundColor: '#065f46',
                color: '#ffffff',
                fontSize: 12,
                fontWeight: 700,
                boxShadow: '0 4px 12px rgba(6, 95, 70, 0.24)',
                whiteSpace: 'nowrap',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                {roles.map((r) => (
                  <span
                    key={r}
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 999,
                      backgroundColor: getRoleColor(r),
                      border: '1px solid rgba(255,255,255,0.85)',
                    }}
                  />
                ))}
              </div>
              <span>{shape.props.label}</span>
              {shape.props.subtitle && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 500,
                    color: '#d1fae5',
                  }}
                >
                  · {shape.props.subtitle}
                </span>
              )}
              {shape.props.metaBadge && (
                <span
                  style={{
                    backgroundColor: 'rgba(255,255,255,0.2)',
                    borderRadius: 999,
                    padding: '1px 7px',
                    fontSize: 10,
                    fontWeight: 600,
                  }}
                >
                  {shape.props.metaBadge}
                </span>
              )}
            </div>
          </div>
        </HTMLContainer>
      );
    }

    // Multi-dimensional tag card underneath each candidate image (01 Concept Exploration)
    if (shape.props.cardMode === 'asset_tags') {
      const tags = shape.props.relatedRoles
        ? shape.props.relatedRoles.split('|').map((t) => t.trim()).filter(Boolean)
        : [];
      const screening = shape.props.metaBadge;
      const screeningColors =
        screening === '保留'
          ? { bg: '#dcfce7', text: '#166534' }
          : screening === '淘汰'
            ? { bg: '#ffe4e6', text: '#be123c' }
            : { bg: '#f1f5f9', text: '#475569' };

      return (
        <HTMLContainer
          id={shape.id}
          style={{
            width: shape.props.w,
            height: shape.props.h,
            pointerEvents: 'none',
            overflow: 'visible',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              width: '100%',
              height: '100%',
              padding: '10px 12px',
              borderRadius: 12,
              backgroundColor: 'rgba(255,255,255,0.96)',
              border: '1px solid #e2e8f0',
              boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)',
              boxSizing: 'border-box',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: '#0f172a',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {shape.props.label}
              </span>
              {screening && (
                <span
                  style={{
                    backgroundColor: screeningColors.bg,
                    color: screeningColors.text,
                    borderRadius: 999,
                    padding: '1px 7px',
                    fontSize: 10,
                    fontWeight: 600,
                    flexShrink: 0,
                  }}
                >
                  {screening}
                </span>
              )}
            </div>

            {tags.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {tags.map((tag, idx) => (
                  <span
                    key={`${tag}-${idx}`}
                    style={{
                      backgroundColor: idx === 0 ? '#065f46' : '#f1f5f9',
                      color: idx === 0 ? '#ffffff' : '#334155',
                      borderRadius: 999,
                      padding: '2px 8px',
                      fontSize: 11,
                      fontWeight: idx === 0 ? 600 : 500,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            <div
              style={{
                fontSize: 10,
                color: '#64748b',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {shape.props.subtitle || '视觉推断 · 实际收纳、重量与材料仍需资料或实物验证'}
            </div>
          </div>
        </HTMLContainer>
      );
    }

    // Direction group column header above clustered images
    if (shape.props.cardMode === 'direction_header') {
      return (
        <HTMLContainer
          id={shape.id}
          style={{
            width: shape.props.w,
            height: shape.props.h,
            pointerEvents: 'none',
            overflow: 'visible',
          }}
        >
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 14px',
              borderRadius: 999,
              backgroundColor: '#065f46',
              color: '#ffffff',
              fontSize: 13,
              fontWeight: 700,
              boxShadow: '0 2px 8px rgba(6, 95, 70, 0.22)',
              whiteSpace: 'nowrap',
            }}
          >
            <span>📂 {shape.props.label}</span>
            {shape.props.subtitle && (
              <span
                style={{
                  backgroundColor: 'rgba(255,255,255,0.2)',
                  borderRadius: 999,
                  padding: '1px 7px',
                  fontSize: 11,
                  fontWeight: 500,
                }}
              >
                {shape.props.subtitle}
              </span>
            )}
          </div>
        </HTMLContainer>
      );
    }

    // On-demand spotlight bbox on the bag image (shown ONLY for the currently inspected issue)
    if (shape.props.cardMode === 'active_bbox') {
      return (
        <HTMLContainer
          id={shape.id}
          style={{
            width: shape.props.w,
            height: shape.props.h,
            pointerEvents: 'none',
            overflow: 'visible',
          }}
        >
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: '100%',
              border: `2.5px dashed ${primaryColor}`,
              backgroundColor: `${primaryColor}20`,
              borderRadius: 8,
              boxSizing: 'border-box',
              boxShadow: `0 0 0 2px rgba(255,255,255,0.85), 0 4px 14px ${primaryColor}35`,
            }}
          >
            <div
              style={{
                position: 'absolute',
                top: -24,
                left: 0,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '2px 8px',
                borderRadius: 999,
                backgroundColor: primaryColor,
                color: '#ffffff',
                fontSize: 11,
                fontWeight: 600,
                whiteSpace: 'nowrap',
                boxShadow: '0 2px 6px rgba(15, 23, 42, 0.22)',
              }}
            >
              <span>📍 {shape.props.label}</span>
            </div>
          </div>
        </HTMLContainer>
      );
    }

    const isConsolidated = shape.props.cardMode === 'consolidated';
    const roles = shape.props.relatedRoles
      ? shape.props.relatedRoles.split(',').filter(Boolean)
      : [shape.props.agentRole];
    const decisionAccent = getDecisionAccent(shape.props.decisionStatus);
    const decisionText = getDecisionLabel(shape.props.decisionStatus);
    const isRejected = shape.props.decisionStatus === 'rejected';
    const hasConflict = shape.props.metaBadge.includes('分歧');

    return (
      <HTMLContainer
        id={shape.id}
        style={{
          width: shape.props.w,
          height: shape.props.h,
          pointerEvents: 'all',
          overflow: 'visible',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 4,
            width: '100%',
            height: '100%',
            padding: '8px 12px',
            borderRadius: 10,
            backgroundColor: '#ffffff',
            border: `1.5px ${isRejected ? 'dashed' : 'solid'} ${isConsolidated ? '#cbd5e1' : primaryColor}`,
            borderLeft: `4px solid ${isConsolidated ? '#0f172a' : primaryColor}`,
            boxShadow: '0 2px 10px rgba(15, 23, 42, 0.08)',
            boxSizing: 'border-box',
            opacity: isRejected ? 0.6 : 1,
            cursor: 'pointer',
          }}
        >
          {/* Top row: Role dots + Title + Badges */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              minWidth: 0,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                minWidth: 0,
                flex: 1,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                {roles.map((r) => (
                  <span
                    key={r}
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 999,
                      backgroundColor: getRoleColor(r),
                    }}
                  />
                ))}
              </div>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#0f172a',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {shape.props.label}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
              {shape.props.metaBadge && (
                <span
                  style={{
                    backgroundColor: hasConflict ? '#ffe4e6' : '#fef3c7',
                    color: hasConflict ? '#be123c' : '#92400e',
                    borderRadius: 999,
                    padding: '1px 6px',
                    fontSize: 10,
                    fontWeight: 600,
                  }}
                >
                  {shape.props.metaBadge}
                </span>
              )}
              <span
                style={{
                  backgroundColor: decisionAccent.bg,
                  color: decisionAccent.text,
                  borderRadius: 999,
                  padding: '1px 6px',
                  fontSize: 10,
                  fontWeight: 600,
                }}
              >
                {decisionText}
              </span>
            </div>
          </div>

          {/* Bottom row: Concise 1-line summary preview */}
          {shape.props.subtitle && (
            <div
              style={{
                fontSize: 11,
                color: '#475569',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                lineHeight: '16px',
              }}
            >
              {shape.props.subtitle}
            </div>
          )}
        </div>
      </HTMLContainer>
    );
  }

  override indicator(shape: ReviewIssueShape) {
    return <rect width={shape.props.w} height={shape.props.h} rx={10} ry={10} />;
  }
}
