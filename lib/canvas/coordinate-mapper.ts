'use client';

import {
  AssetRecordType,
  createShapeId,
  type Editor,
  type TLAssetId,
  type TLImageShape,
  type TLShapeId,
} from 'tldraw';
import { SPECIALIST_AGENTS } from '@/lib/ai/agent-configs';
import type { ReviewIssueShape } from '@/lib/canvas/shapes/review-issue-shape';
import {
  AGENT_ROLES,
  SCREENING_STATUS_LABELS,
  type AgentIssue,
  type AgentRole,
  type ConsolidatedIssue,
  type DecisionStatus,
  type HumanDecision,
  type NormalizedBBox,
  type ProjectAsset,
} from '@/lib/types/review';

export type CanvasAnnotationMode = 'explore' | 'role_group' | 'consolidated';

export interface MultiImageComparisonAnchor {
  reviewId: string;
  assetIds: string[];
  x: number;
  y: number;
}

const TARGET_IMAGE_DISPLAY_HEIGHT = 460;
const RIGHT_GUTTER_OFFSET_X = 24;
const CARD_WIDTH = 268;
const CARD_HEIGHT = 68;
const CARD_GAP_Y = 12;
const IMAGE_GAP_X = CARD_WIDTH + 96;

export function getImageShapeId(assetId: string): TLShapeId {
  return createShapeId(`design-img-${assetId}`);
}

export function getImageAssetRecordId(assetId: string): TLAssetId {
  return AssetRecordType.createId(`design-asset-${assetId}`);
}

export function getRoleGroupShapeId(assetId: string, role: AgentRole): TLShapeId {
  return createShapeId(`review-group-${assetId}-${role}`);
}

export function getComparisonGroupShapeId(reviewId: string, role: AgentRole): TLShapeId {
  return createShapeId(`review-compare-${reviewId}-${role}`);
}

export function getComparisonFrameShapeId(reviewId: string): TLShapeId {
  return createShapeId(`review-frame-${reviewId}`);
}

export function getActiveSpotlightShapeId(assetId?: string): TLShapeId {
  return createShapeId(assetId ? `active-bbox-spotlight-${assetId}` : 'active-bbox-spotlight');
}

export function getConsolidatedShapeId(consolidatedId: string): TLShapeId {
  return createShapeId(`review-topic-${consolidatedId}`);
}

export function getIssueShapeId(issueId: string): TLShapeId {
  return createShapeId(`review-issue-${issueId}`);
}

export function getAssetTagsShapeId(assetId: string): TLShapeId {
  return createShapeId(`asset-tags-${assetId}`);
}

export function getDirectionHeaderShapeId(groupKey: string): TLShapeId {
  const safeKey = Array.from(groupKey)
    .map((ch) => ch.charCodeAt(0).toString(36))
    .join('-');
  return createShapeId(`dir-header-${safeKey}`);
}

export interface SavedImageLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

const LAYOUT_STORAGE_PREFIX = 'design-canvas-layout:';

export function loadSavedImageLayouts(
  projectId: string
): Record<string, SavedImageLayout> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${LAYOUT_STORAGE_PREFIX}${projectId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SavedImageLayout>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveImageLayoutsFromEditor(
  projectId: string,
  editor: Editor
): Record<string, SavedImageLayout> {
  if (typeof window === 'undefined') return {};
  const existing = loadSavedImageLayouts(projectId);
  const next: Record<string, SavedImageLayout> = { ...existing };

  for (const shape of editor.getCurrentPageShapes()) {
    if (shape.type !== 'image') continue;
    const img = shape as TLImageShape;
    const assetId = (img.meta as { assetId?: string } | undefined)?.assetId;
    if (!assetId) continue;
    next[assetId] = {
      x: Math.round(img.x),
      y: Math.round(img.y),
      w: Math.round(img.props.w),
      h: Math.round(img.props.h),
    };
  }

  try {
    window.localStorage.setItem(`${LAYOUT_STORAGE_PREFIX}${projectId}`, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

/**
 * Physically rearranges all design images on the tldraw canvas into vertical columns
 * grouped by their AI-classified primary `direction_tag`, leaving room below each image
 * for its multi-dimensional tag card.
 */
export function arrangeAssetsByDirectionOnCanvas(
  editor: Editor,
  assets: ProjectAsset[],
  projectId?: string
): number {
  if (assets.length === 0) return 0;

  const groups = new Map<string, ProjectAsset[]>();
  for (const asset of assets) {
    const key = asset.direction_tag?.trim() || '未分类方向';
    const list = groups.get(key) ?? [];
    list.push(asset);
    groups.set(key, list);
  }

  let colX = 80;
  const startY = 110;
  const tagCardReserveH = 128;
  const rowGapY = 36;
  const colGapX = 90;
  let movedCount = 0;

  for (const groupAssets of groups.values()) {
    let rowY = startY;
    let maxColW = 320;

    for (const asset of groupAssets) {
      const shapeId = getImageShapeId(asset.asset_id);
      const shape = editor.getShape<TLImageShape>(shapeId);
      if (!shape) continue;

      maxColW = Math.max(maxColW, shape.props.w);
      if (shape.x !== colX || shape.y !== rowY) {
        editor.updateShape<TLImageShape>({
          id: shapeId,
          type: 'image',
          x: colX,
          y: rowY,
        });
        movedCount += 1;
      }
      rowY += shape.props.h + tagCardReserveH + rowGapY;
    }

    colX += maxColW + colGapX;
  }

  editor.zoomToFit({ animation: { duration: 300 } });
  if (projectId) {
    saveImageLayoutsFromEditor(projectId, editor);
  }
  return movedCount;
}

export function isValidNormalizedBBox(
  bbox: NormalizedBBox | null | undefined
): bbox is NormalizedBBox {
  if (!bbox || bbox.type !== 'normalized_bbox') return false;
  const { x, y, width, height } = bbox;
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return false;
  }
  if (x < 0 || x > 1 || y < 0 || y > 1 || width <= 0 || height <= 0) {
    return false;
  }
  return true;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('无法读取图片 DataURL'));
    };
    reader.onerror = () => reject(new Error('读取图片 DataURL 失败'));
    reader.readAsDataURL(blob);
  });
}

function summarizeShort(text: string, maxLen: number): string {
  const first = text.split(/[。！？\n]/)[0]?.trim() || text.trim();
  return first.length <= maxLen ? first : `${first.slice(0, maxLen)}…`;
}

/**
 * Places uploaded design images onto the tldraw canvas idempotently (no duplicates)
 * and renders clean right-side summary cards in either:
 *  - 'role_group' (Scheme 1): max 4 specialist summary cards per image (including whole-bag/missing-data issues)
 *  - 'consolidated' (Scheme 2): deduplicated core topic cards from Orchestrator consolidation
 */
export async function syncProjectToCanvas(params: {
  editor: Editor;
  projectId?: string;
  assets: ProjectAsset[];
  issues: AgentIssue[];
  consolidatedIssues?: ConsolidatedIssue[];
  comparisonAnchors?: MultiImageComparisonAnchor[];
  decisionsMap: Record<string, HumanDecision>;
  viewMode: CanvasAnnotationMode;
}): Promise<{
  placedImages: number;
  placedCards: number;
  attachedIssues: number;
  unattachedIssues: number;
}> {
  const {
    editor,
    projectId,
    assets,
    issues,
    consolidatedIssues = [],
    comparisonAnchors = [],
    decisionsMap,
    viewMode,
  } = params;

  const savedLayouts = projectId ? loadSavedImageLayouts(projectId) : {};
  let cursorX = 60;
  const baseY = 60;
  let placedImages = 0;

  // 1. Ensure each uploaded design image exists as a tldraw image asset + shape
  const imageBoundsMap = new Map<string, { x: number; y: number; w: number; h: number }>();

  for (const asset of assets) {
    const shapeId = getImageShapeId(asset.asset_id);
    const assetRecordId = getImageAssetRecordId(asset.asset_id);
    const existingShape = editor.getShape<TLImageShape>(shapeId);

    const aspect = asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 1;
    const displayH = TARGET_IMAGE_DISPLAY_HEIGHT;
    const displayW = Math.round(displayH * aspect);

    if (!editor.getAsset(assetRecordId)) {
      const dataUrl = await blobToDataUrl(asset.blob);
      editor.createAssets([
        {
          id: assetRecordId,
          type: 'image',
          typeName: 'asset',
          props: {
            name: asset.filename,
            src: dataUrl,
            w: asset.width || displayW,
            h: asset.height || displayH,
            mimeType: asset.mime_type,
            isAnimated: false,
          },
          meta: { assetId: asset.asset_id },
        },
      ]);
    }

    if (existingShape) {
      imageBoundsMap.set(asset.asset_id, {
        x: existingShape.x,
        y: existingShape.y,
        w: existingShape.props.w,
        h: existingShape.props.h,
      });
      cursorX = Math.max(cursorX, existingShape.x + existingShape.props.w + IMAGE_GAP_X);
    } else {
      const savedPos = savedLayouts[asset.asset_id];
      const placeX = savedPos ? savedPos.x : cursorX;
      const placeY = savedPos ? savedPos.y : baseY;
      const placeW = savedPos && savedPos.w > 20 ? savedPos.w : displayW;
      const placeH = savedPos && savedPos.h > 20 ? savedPos.h : displayH;

      editor.createShape({
        id: shapeId,
        type: 'image',
        x: placeX,
        y: placeY,
        props: {
          assetId: assetRecordId,
          w: placeW,
          h: placeH,
        },
        meta: { assetId: asset.asset_id },
      });
      imageBoundsMap.set(asset.asset_id, {
        x: placeX,
        y: placeY,
        w: placeW,
        h: placeH,
      });
      cursorX = Math.max(cursorX, placeX + placeW + IMAGE_GAP_X);
      placedImages += 1;
    }
  }

  // 2. Build desired right-side cards for the active viewMode
  const desiredShapeIds = new Set<TLShapeId>();
  let placedCards = 0;
  let attachedIssues = 0;
  let unattachedIssues = 0;

  const upsertCard = (
    shapeId: TLShapeId,
    x: number,
    y: number,
    props: ReviewIssueShape['props']
  ) => {
    desiredShapeIds.add(shapeId);
    const existing = editor.getShape<ReviewIssueShape>(shapeId);
    if (existing) {
      const needsUpdate =
        existing.x !== x ||
        existing.y !== y ||
        existing.props.w !== props.w ||
        existing.props.h !== props.h ||
        existing.props.label !== props.label ||
        existing.props.subtitle !== props.subtitle ||
        existing.props.metaBadge !== props.metaBadge ||
        existing.props.decisionStatus !== props.decisionStatus ||
        existing.props.cardMode !== props.cardMode ||
        existing.props.relatedRoles !== props.relatedRoles;

      if (needsUpdate) {
        editor.updateShape<ReviewIssueShape>({
          id: shapeId,
          type: 'review-issue',
          x,
          y,
          props,
        });
      }
    } else {
      editor.createShape<ReviewIssueShape>({
        id: shapeId,
        type: 'review-issue',
        x,
        y,
        props,
      });
    }
    placedCards += 1;
  };

  if (viewMode === 'explore') {
    // 01 Concept Exploration mode: keep canvas free of review cards, but render
    // multi-dimensional tag cards below each classified image + direction group headers
    attachedIssues = issues.filter((i) => i.asset_id && imageBoundsMap.has(i.asset_id)).length;
    unattachedIssues = issues.length - attachedIssues;

    const groupBounds = new Map<
      string,
      { minX: number; minY: number; count: number }
    >();

    for (const asset of assets) {
      const imgBounds = imageBoundsMap.get(asset.asset_id);
      if (!imgBounds) continue;

      const tags =
        asset.multi_tags && asset.multi_tags.length > 0
          ? asset.multi_tags
          : asset.direction_tag
            ? [asset.direction_tag]
            : [];

      if (tags.length > 0 || asset.screening_status) {
        const screeningLabel = asset.screening_status
          ? SCREENING_STATUS_LABELS[asset.screening_status]
          : '';
        upsertCard(
          getAssetTagsShapeId(asset.asset_id),
          imgBounds.x,
          imgBounds.y + imgBounds.h + 10,
          {
            w: Math.max(imgBounds.w, 250),
            h: 106,
            issueId: `asset-tags:${asset.asset_id}`,
            assetId: asset.asset_id,
            agentRole: 'market',
            decisionStatus: 'pending',
            certaintyLabel: 'needs_verification',
            label: asset.filename.replace(/\.[^.]+$/, ''),
            overlapIndex: 0,
            cardMode: 'asset_tags',
            subtitle:
              asset.direction_reason ||
              '视觉推断 · 实际收纳、重量与材料仍需资料或实物验证',
            metaBadge: screeningLabel,
            relatedRoles: tags.join('|'),
          }
        );
      }

      if (asset.direction_tag?.trim()) {
        const key = asset.direction_tag.trim();
        const prev = groupBounds.get(key);
        if (!prev) {
          groupBounds.set(key, { minX: imgBounds.x, minY: imgBounds.y, count: 1 });
        } else {
          prev.minX = Math.min(prev.minX, imgBounds.x);
          prev.minY = Math.min(prev.minY, imgBounds.y);
          prev.count += 1;
        }
      }
    }

    for (const [dirName, gb] of groupBounds.entries()) {
      upsertCard(
        getDirectionHeaderShapeId(dirName),
        gb.minX,
        gb.minY - 46,
        {
          w: 220,
          h: 34,
          issueId: `dir-header:${dirName}`,
          assetId: '',
          agentRole: 'market',
          decisionStatus: 'pending',
          certaintyLabel: 'needs_verification',
          label: dirName,
          overlapIndex: 0,
          cardMode: 'direction_header',
          subtitle: `${gb.count} 个方案`,
          metaBadge: '',
          relatedRoles: '',
        }
      );
    }
  } else if (viewMode === 'consolidated' && consolidatedIssues.length > 0) {
    // Scheme 2: Deduplicated core topic cards attached to their primary design image
    const issueById = new Map(issues.map((i) => [i.issue_id, i]));
    const firstAssetId = assets[0]?.asset_id;
    const topicsByAsset = new Map<string, ConsolidatedIssue[]>();

    for (const topic of consolidatedIssues) {
      let targetAssetId: string | undefined;
      for (const srcId of topic.source_issue_ids) {
        const src = issueById.get(srcId);
        if (src?.asset_id && imageBoundsMap.has(src.asset_id)) {
          targetAssetId = src.asset_id;
          break;
        }
      }
      targetAssetId = targetAssetId ?? firstAssetId;
      if (!targetAssetId || !imageBoundsMap.has(targetAssetId)) continue;

      const list = topicsByAsset.get(targetAssetId) ?? [];
      list.push(topic);
      topicsByAsset.set(targetAssetId, list);
    }

    for (const [assetId, topics] of topicsByAsset.entries()) {
      const imgBounds = imageBoundsMap.get(assetId);
      if (!imgBounds) continue;

      topics.forEach((topic, idx) => {
        const shapeId = getConsolidatedShapeId(topic.consolidated_id);
        const decisionStatus: DecisionStatus =
          decisionsMap[topic.consolidated_id]?.decision_status ?? topic.decision_status;
        const agentNames = topic.related_agents
          .map((r) => SPECIALIST_AGENTS[r]?.shortLabel ?? r)
          .join('+');
        const hasConflict = topic.disagreements.length > 0;

        upsertCard(
          shapeId,
          imgBounds.x + imgBounds.w + RIGHT_GUTTER_OFFSET_X,
          imgBounds.y + idx * (CARD_HEIGHT + CARD_GAP_Y),
          {
            w: CARD_WIDTH,
            h: CARD_HEIGHT,
            issueId: `topic:${topic.consolidated_id}`,
            assetId,
            agentRole: topic.related_agents[0] ?? 'structure',
            decisionStatus,
            certaintyLabel: 'needs_verification',
            label: summarizeShort(topic.summary, 18),
            overlapIndex: idx,
            cardMode: 'consolidated',
            subtitle: `${agentNames} · 整合 ${topic.source_issue_ids.length} 条意见`,
            metaBadge: hasConflict ? `含分歧(${topic.disagreements.length})` : '',
            relatedRoles: topic.related_agents.join(','),
          }
        );
      });
    }
    attachedIssues = issues.filter((i) => i.asset_id && imageBoundsMap.has(i.asset_id)).length;
    unattachedIssues = issues.length - attachedIssues;
  } else {
    // Scheme 1: At most 4 clean specialist summary cards per design image
    // Plus dedicated side-by-side comparison cards right next to any multi-image selection anchor!
    const comparisonReviewIds = new Set(comparisonAnchors.map((a) => a.reviewId));
    const grouped = new Map<string, Map<AgentRole, AgentIssue[]>>();
    const fallbackAssetId = assets[0]?.asset_id;

    for (const issue of issues) {
      // Issues belonging to a multi-image comparison review are placed beside that comparison selection
      if (issue.review_id && comparisonReviewIds.has(issue.review_id)) {
        attachedIssues += 1;
        continue;
      }

      const targetAssetId =
        issue.asset_id && imageBoundsMap.has(issue.asset_id)
          ? issue.asset_id
          : fallbackAssetId;

      if (!targetAssetId || !imageBoundsMap.has(targetAssetId)) {
        unattachedIssues += 1;
        continue;
      }

      attachedIssues += 1;
      if (!grouped.has(targetAssetId)) {
        grouped.set(targetAssetId, new Map());
      }
      const byRole = grouped.get(targetAssetId)!;
      const list = byRole.get(issue.agent_role) ?? [];
      list.push(issue);
      byRole.set(issue.agent_role, list);
    }

    // Render ONE clean enclosing Review Frame circling all reviewed images together!
    // Clicking ANY area of the frame opens the unified multi-image review drawer (no scattered cards).
    const frameIdsToSendBack: TLShapeId[] = [];
    for (const anchor of comparisonAnchors) {
      const reviewIssues = issues.filter((i) => i.review_id === anchor.reviewId);
      if (reviewIssues.length === 0) continue;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const validIds: string[] = [];

      for (const aid of anchor.assetIds) {
        const b = imageBoundsMap.get(aid);
        if (!b) continue;
        validIds.push(aid);
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.w);
        maxY = Math.max(maxY, b.y + b.h);
      }
      if (validIds.length === 0 || !Number.isFinite(minX)) continue;

      const pad = 28;
      const frameX = minX - pad;
      const frameY = minY - pad;
      const frameW = maxX - minX + pad * 2;
      const frameH = maxY - minY + pad * 2;

      const activeRoles = AGENT_ROLES.filter((role) =>
        reviewIssues.some((i) => i.agent_role === role)
      );
      const decidedCount = reviewIssues.filter((i) => {
        const st = decisionsMap[i.issue_id]?.decision_status;
        return st && st !== 'pending';
      }).length;
      const statusBadge =
        decidedCount === reviewIssues.length
          ? '已全部确认'
          : decidedCount > 0
            ? `${decidedCount}/${reviewIssues.length} 已审`
            : '点击查看全部';

      const frameShapeId = getComparisonFrameShapeId(anchor.reviewId);
      upsertCard(frameShapeId, frameX, frameY, {
        w: frameW,
        h: frameH,
        issueId: `frame:${anchor.reviewId}`,
        assetId: validIds.join(','),
        agentRole: activeRoles[0] ?? 'structure',
        decisionStatus: decidedCount === reviewIssues.length ? 'accepted' : 'pending',
        certaintyLabel: 'needs_verification',
        label: `多图协同评审组（${validIds.length} 张 · ${reviewIssues.length} 条意见）`,
        overlapIndex: 0,
        cardMode: 'comparison_frame',
        subtitle: `${activeRoles.map((r) => SPECIALIST_AGENTS[r].shortLabel).join(' / ')}`,
        metaBadge: statusBadge,
        relatedRoles: activeRoles.join(','),
      });
      frameIdsToSendBack.push(frameShapeId);
    }

    if (frameIdsToSendBack.length > 0) {
      editor.sendToBack(frameIdsToSendBack);
    }

    for (const [assetId, byRole] of grouped.entries()) {
      const imgBounds = imageBoundsMap.get(assetId);
      if (!imgBounds) continue;

      let slotIndex = 0;
      for (const role of AGENT_ROLES) {
        const roleIssues = byRole.get(role);
        if (!roleIssues || roleIssues.length === 0) continue;

        const meta = SPECIALIST_AGENTS[role];
        const shapeId = getRoleGroupShapeId(assetId, role);

        const wholeBagCount = roleIssues.filter(
          (i) => !isValidNormalizedBBox(i.location)
        ).length;
        const decidedCount = roleIssues.filter((i) => {
          const st = decisionsMap[i.issue_id]?.decision_status;
          return st && st !== 'pending';
        }).length;

        const previewObjects = Array.from(
          new Set(roleIssues.map((i) => i.design_object))
        )
          .slice(0, 2)
          .join('、');
        const subtitle =
          roleIssues.length > 2 ? `${previewObjects} 等` : previewObjects;

        const metaBadge =
          wholeBagCount > 0 ? `含${wholeBagCount}整图` : '';
        const statusSummary =
          decidedCount === roleIssues.length
            ? '已全部确认'
            : decidedCount > 0
              ? `${decidedCount}/${roleIssues.length} 已审`
              : '待确认';

        upsertCard(
          shapeId,
          imgBounds.x + imgBounds.w + RIGHT_GUTTER_OFFSET_X,
          imgBounds.y + slotIndex * (CARD_HEIGHT + CARD_GAP_Y),
          {
            w: CARD_WIDTH,
            h: CARD_HEIGHT,
            issueId: `group:${assetId}:${role}`,
            assetId,
            agentRole: role,
            decisionStatus:
              decidedCount === roleIssues.length ? 'accepted' : statusSummary,
            certaintyLabel: 'needs_verification',
            label: `${meta.name} (${roleIssues.length}条)`,
            overlapIndex: slotIndex,
            cardMode: 'role_group',
            subtitle,
            metaBadge,
            relatedRoles: role,
          }
        );
        slotIndex += 1;
      }
    }
  }

  // 3. Remove obsolete review-issue shapes on canvas (keep active spotlights & never delete IndexedDB data)
  const existingReviewShapes = editor
    .getCurrentPageShapes()
    .filter(
      (s) =>
        s.type === 'review-issue' &&
        (s as ReviewIssueShape).props.cardMode !== 'active_bbox' &&
        !desiredShapeIds.has(s.id)
    );

  if (existingReviewShapes.length > 0) {
    editor.deleteShapes(existingReviewShapes.map((s) => s.id));
  }

  return { placedImages, placedCards, attachedIssues, unattachedIssues };
}

const MULTI_IMAGE_COMMONALITY_RE =
  /共性|共同|均存在|均采用|均偏|四张|多张|全部|所有方案|各方案|整体|普遍|都有|对比|横向|几款|几套/;

/**
 * Renders on-demand dashed spotlight boxes for the currently inspected issue.
 * Supports multi-image highlighting: if an issue or commonality applies to multiple
 * target images (via `related_asset_ids` or multi-image group commonality), ALL
 * affected images are highlighted simultaneously!
 */
export function syncActiveIssueSpotlight(
  editor: Editor,
  activeIssue: AgentIssue | null | undefined,
  groupAssetIds?: string[]
): void {
  // Always clear previous spotlight shapes first
  const prevSpotlights = editor
    .getCurrentPageShapes()
    .filter(
      (s) => s.type === 'review-issue' && (s as ReviewIssueShape).props.cardMode === 'active_bbox'
    );
  if (prevSpotlights.length > 0) {
    editor.deleteShapes(prevSpotlights.map((s) => s.id));
  }

  if (!activeIssue) return;

  // Determine ALL target asset IDs to highlight on canvas
  const targetIds = new Set<string>();
  if (activeIssue.related_asset_ids && activeIssue.related_asset_ids.length > 0) {
    for (const id of activeIssue.related_asset_ids) {
      if (editor.getShape<TLImageShape>(getImageShapeId(id))) {
        targetIds.add(id);
      }
    }
  }
  if (activeIssue.asset_id && editor.getShape<TLImageShape>(getImageShapeId(activeIssue.asset_id))) {
    targetIds.add(activeIssue.asset_id);
  }

  // If this issue belongs to a multi-image group and describes a shared commonality (or has no single-image bbox),
  // highlight ALL images in that reviewed group simultaneously!
  if (groupAssetIds && groupAssetIds.length >= 2) {
    const combinedText = `${activeIssue.design_object} ${activeIssue.description} ${activeIssue.evidence.join(' ')}`;
    const isCommonality =
      !isValidNormalizedBBox(activeIssue.location) || MULTI_IMAGE_COMMONALITY_RE.test(combinedText);
    if (isCommonality) {
      for (const id of groupAssetIds) {
        if (editor.getShape<TLImageShape>(getImageShapeId(id))) {
          targetIds.add(id);
        }
      }
    }
  }

  if (targetIds.size === 0) return;

  const roleShort =
    SPECIALIST_AGENTS[activeIssue.agent_role]?.shortLabel ?? activeIssue.agent_role;
  const isMultiTarget = targetIds.size >= 2;
  const createdIds: TLShapeId[] = [];

  for (const targetAssetId of targetIds) {
    const imgShape = editor.getShape<TLImageShape>(getImageShapeId(targetAssetId));
    if (!imgShape) continue;

    const useLocalBBox =
      targetAssetId === activeIssue.asset_id && isValidNormalizedBBox(activeIssue.location);

    let x: number;
    let y: number;
    let w: number;
    let h: number;

    if (useLocalBBox && activeIssue.location) {
      const bbox = activeIssue.location;
      const clampedW = Math.min(bbox.width, 1 - bbox.x);
      const clampedH = Math.min(bbox.height, 1 - bbox.y);
      x = imgShape.x + bbox.x * imgShape.props.w;
      y = imgShape.y + bbox.y * imgShape.props.h;
      w = Math.max(24, clampedW * imgShape.props.w);
      h = Math.max(24, clampedH * imgShape.props.h);
    } else {
      x = imgShape.x - 4;
      y = imgShape.y - 4;
      w = imgShape.props.w + 8;
      h = imgShape.props.h + 8;
    }

    const spotlightId = getActiveSpotlightShapeId(targetAssetId);
    editor.createShape<ReviewIssueShape>({
      id: spotlightId,
      type: 'review-issue',
      x,
      y,
      props: {
        w,
        h,
        issueId: activeIssue.issue_id,
        assetId: targetAssetId,
        agentRole: activeIssue.agent_role,
        decisionStatus: 'pending',
        certaintyLabel: activeIssue.certainty_label,
        label: isMultiTarget
          ? `共性定位 · ${roleShort} · ${activeIssue.design_object}`
          : `${roleShort} · ${activeIssue.design_object}`,
        overlapIndex: 0,
        cardMode: 'active_bbox',
        subtitle: '',
        metaBadge: '',
        relatedRoles: activeIssue.agent_role,
      },
    });
    createdIds.push(spotlightId);
  }

  if (createdIds.length > 0) {
    editor.bringToFront(createdIds);
  }
}

export function focusCanvasCard(
  editor: Editor,
  target: {
    issueId?: string;
    assetId?: string;
    agentRole?: AgentRole;
    consolidatedId?: string;
    comparisonReviewId?: string;
  }
): boolean {
  const candidates: TLShapeId[] = [];
  if (target.consolidatedId) {
    candidates.push(getConsolidatedShapeId(target.consolidatedId));
  }
  if (target.comparisonReviewId) {
    candidates.push(getComparisonFrameShapeId(target.comparisonReviewId));
    if (target.agentRole) {
      candidates.push(getComparisonGroupShapeId(target.comparisonReviewId, target.agentRole));
    }
  }
  if (target.assetId && target.agentRole) {
    candidates.push(getRoleGroupShapeId(target.assetId, target.agentRole));
  }
  if (target.issueId) {
    candidates.push(getIssueShapeId(target.issueId));
  }

  for (const shapeId of candidates) {
    const shape = editor.getShape(shapeId);
    if (shape) {
      editor.select(shapeId);
      editor.zoomToSelection({ animation: { duration: 280 } });
      return true;
    }
  }
  return false;
}
