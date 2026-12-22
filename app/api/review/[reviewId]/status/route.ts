import { NextResponse } from 'next/server';
import { buildSummaryNotice, getOrderedAgents } from '@/lib/review/orchestrator';
import { getReviewTask } from '@/lib/review/task-store';

export async function GET(
  _req: Request,
  context: { params: Promise<{ reviewId: string }> }
) {
  const { reviewId } = await context.params;
  const task = getReviewTask(reviewId);

  if (!task) {
    return NextResponse.json(
      { error: `未找到评审任务 ${reviewId}` },
      { status: 404 }
    );
  }

  const agents = getOrderedAgents(task);
  const summaryNotice = buildSummaryNotice(agents);

  return NextResponse.json({
    reviewId: task.reviewId,
    projectId: task.projectId,
    phase: task.phase,
    crossExamLocked: task.crossExamLocked,
    agents,
    summaryNotice,
    crossExaminations: task.crossExaminations,
    consolidatedIssues: task.consolidatedIssues,
    updatedAt: task.updatedAt,
  });
}
