'use client';

import { defaultShapeUtils } from 'tldraw';
import { ReviewIssueShapeUtil } from '@/lib/canvas/shapes/review-issue-shape';

/**
 * Single source of truth for custom tldraw shapes.
 * MUST be registered in BOTH `useSync({ shapeUtils: allShapeUtils })`
 * AND `<Tldraw shapeUtils={customShapeUtils} />` so sync and rendering never diverge.
 */
export const customShapeUtils = [ReviewIssueShapeUtil] as const;

export const allShapeUtils = [...defaultShapeUtils, ...customShapeUtils];

export { ReviewIssueShapeUtil, type ReviewIssueShape } from '@/lib/canvas/shapes/review-issue-shape';
