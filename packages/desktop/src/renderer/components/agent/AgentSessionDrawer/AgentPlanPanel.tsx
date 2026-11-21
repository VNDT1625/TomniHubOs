import { ipcBridge } from '@/common';
import type { ConversationPlan } from '@/common/chat/slash/planCommand';
import { Button, Message, Progress, Tag } from '@arco-design/web-react';
import React, { useCallback, useEffect, useState } from 'react';

const labels: Record<ConversationPlan['status'], string> = {
  drafting: 'Agent đang lập kế hoạch (chỉ đọc)',
  awaiting_approval: 'Chờ bạn phê duyệt',
  approved: 'Đã duyệt · chờ bắt đầu',
  executing: 'Đang thực hiện',
  awaiting_verification: 'Đã kết thúc lượt chạy · cần xác minh các bước còn lại',
  completed: 'Hoàn thành theo cập nhật của Agent',
  failed: 'Không thể hoàn tất',
  rejected: 'Đã hủy',
};
export const AgentPlanPanel: React.FC<{ conversationId?: string | null; active: boolean }> = ({
  conversationId, active,
}) => {
  const [plan, setPlan] = useState<ConversationPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    if (!conversationId) { setPlan(null); return; }
    try {
      const next = await ipcBridge.conversation.getPlan.invoke({ conversation_id: conversationId });
      setPlan(next);
    } catch { setPlan(null); }
  }, [conversationId]);
  useEffect(() => {
    if (!active || !conversationId) return;
    void refresh();
    return ipcBridge.conversation.listChanged.on((event) => {
      if (event.conversation_id === conversationId) void refresh();
    });
  }, [active, conversationId, refresh]);
  const decide = async (approved: boolean) => {
    if (!conversationId || !plan || plan.status !== 'awaiting_approval' || busy) return;
    setBusy(true);
    try {
      const next = await ipcBridge.conversation.decidePlan.invoke({
        conversation_id: conversationId, revision: plan.revision, approved,
      });
      setPlan(next);
      if (approved) {
        // User approval is durable before dispatch. The ordinary send path and all its guards still apply.
        await ipcBridge.conversation.sendMessage.invoke({ conversation_id: conversationId, input: '/plan-run' });
      }
      Message.success(approved ? 'Đã phê duyệt kế hoạch' : 'Đã hủy kế hoạch');
      await refresh();
    } catch (error) {
      Message.error(error instanceof Error ? error.message : 'Không thể cập nhật Plan');
      await refresh();
    } finally { setBusy(false); }
  };
  if (!conversationId) return <div className='text-t-secondary'>Mở một cuộc trò chuyện để xem Plan.</div>;
  if (!plan) return <div className='text-t-secondary'>Chưa có Plan. Nhập <code>/plan mục tiêu</code> trong ô chat để tạo.</div>;
  const done = plan.steps.filter((step) => step.status === 'completed').length;
  const progress = plan.steps.length ? Math.round((done / plan.steps.length) * 100) : 0;
  return (
    <div className='flex flex-col gap-12px overflow-y-auto h-full pr-8px' data-testid='agent-plan-panel'>
      <div className='font-600 text-16px break-words'>{plan.goal}</div>
      <div className='flex gap-8px items-center flex-wrap'>
        <Tag color={plan.status === 'completed' ? 'green' : plan.status === 'failed' ? 'red' : 'arcoblue'}>
          {labels[plan.status]}
        </Tag>
        <span className='text-12px text-t-tertiary'>Revision {plan.revision}</span>
      </div>
      <Progress percent={progress} showText formatText={() => `${done}/${plan.steps.length} bước`} />
      <div className='flex flex-col gap-8px'>
        {plan.steps.map((step, index) => (
          <div key={step.id} className='rounded-8px border border-solid border-border-2 p-10px' data-testid={`plan-step-${step.id}`}>
            <div className='flex gap-8px items-center'>
              <span className='font-600 text-t-primary'>{index + 1}. {step.title}</span>
              <Tag size='small' color={step.status === 'completed' ? 'green' : step.status === 'failed' ? 'red' : step.status === 'running' ? 'blue' : 'gray'}>{step.status}</Tag>
            </div>
          </div>
        ))}
      </div>
      {plan.successCriteria.length > 0 && (
        <div className='flex flex-col gap-6px'>
          <strong>Tiêu chí hoàn thành</strong>
          {plan.successCriteria.map((criterion, i) => <div key={i} className='text-t-secondary'>• {criterion}</div>)}
        </div>
      )}
      {plan.error && <div className='text-red-6'>{plan.error}. Hãy gửi /plan với yêu cầu mới để tạo lại.</div>}
      {plan.status === 'awaiting_approval' && (
        <div className='flex gap-8px'>
          <Button loading={busy} type='primary' onClick={() => void decide(true)} data-testid='approve-plan'>Duyệt & thực hiện</Button>
          <Button disabled={busy} onClick={() => void decide(false)} data-testid='reject-plan'>Hủy</Button>
        </div>
      )}
      {plan.status === 'awaiting_approval' && (
        <div className='text-12px text-t-tertiary'>Để yêu cầu chỉnh sửa, gửi /plan cùng mục tiêu đã điều chỉnh. Agent sẽ lập bản mới và lại chờ duyệt.</div>
      )}
      {plan.status === 'awaiting_verification' && (
        <div className='text-12px text-t-secondary'>Các bước chưa được Agent đánh dấu đã kiểm chứng sẽ không tự động tính là hoàn thành.</div>
      )}
    </div>
  );
};
export default AgentPlanPanel;
