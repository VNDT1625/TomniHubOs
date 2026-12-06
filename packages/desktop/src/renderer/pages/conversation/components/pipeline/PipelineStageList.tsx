/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Select, Switch, Tag, Tooltip } from '@arco-design/web-react';
import { Book, Brain, Connection, Copy, Delete, Down, FileCode, Lightning, Shield, Up } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './ChatPipelineModal.module.css';
import type { PipelineEditor } from './usePipelineEditor';

export const StageIcon: React.FC<{ name?: string }> = ({ name }) => {
  const common = { theme: 'outline' as const, size: '18', fill: 'currentColor' };
  switch (name) {
    case 'Shield':
      return <Shield {...common} />;
    case 'Brain':
      return <Brain {...common} />;
    case 'Book':
      return <Book {...common} />;
    case 'Wrench':
    case 'Lightning':
      return <Lightning {...common} />;
    case 'FileCode':
      return <FileCode {...common} />;
    default:
      return <Connection {...common} />;
  }
};

type Props = Readonly<{ editor: PipelineEditor; visual?: boolean }>;

export const PipelineStageList: React.FC<Props> = ({ editor, visual = false }) => {
  const { t } = useTranslation();
    const stages = editor.definition?.stages ?? [];
  const [draggedId, setDraggedId] = React.useState<string>();
  const displayStages = stages.map((stage, index) => ({ stage, index }));
  const arranged = visual ? [...displayStages.filter(({ stage }) => stage.phase !== 'post_model'), ...displayStages.filter(({ stage }) => stage.phase === 'post_model')] : displayStages;
  const renderBoundary = () => <div className='tomny-harness-agent-node'><Connection theme='outline' size='22' fill='currentColor' /><strong>Tomny Agent</strong></div>;
  const samePhase = (from: number, to: number) => from >= 0 && from < stages.length && to >= 0 && to < stages.length && (stages[from].phase === 'post_model') === (stages[to].phase === 'post_model');


  return (
    <div className={styles.listColumn}>
      <div className={styles.listHeader}>
        <span className={styles.listTitle}>{t('conversation.pipeline.stagesTitle')}</span>
        <Tag size='small'>{t('conversation.pipeline.stageCount', { count: stages.length })}</Tag>
      </div>

            <div className={visual ? styles.list + ' tomny-harness-stage-track' : styles.list} role='list'>
        {visual && <div className='tomny-harness-endpoint'>{t('conversation.pipeline.phase.pre_model')}</div>}
        {stages.length === 0 && <div className={styles.hint}>{t('conversation.pipeline.emptyStages')}</div>}
                {arranged.map(({ stage, index }, position) => {
          const meta = editor.metaById.get(stage.stageRegistryId);
          const name = editor.stageName(meta, stage.stageRegistryId);
          const phase = meta?.phase ?? stage.phase;
          const selected = stage.id === editor.selectedId;
          const rowClass = [styles.row, selected ? styles.rowActive : '', stage.enabled ? '' : styles.rowOff]
            .filter(Boolean)
            .join(' ');
          return (
                        <React.Fragment key={stage.id}>
              {visual && stage.phase === 'post_model' && (position === 0 || arranged[position - 1].stage.phase !== 'post_model') && <>{renderBoundary()}<div className='tomny-harness-endpoint'>{t('conversation.pipeline.phase.post_model')}</div></>}
            <div
              role='listitem'
              data-harness-stage={visual ? stage.id : undefined}
              draggable={visual}
              onDragStart={event => { if (visual) { setDraggedId(stage.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', stage.id); } }}
              onDragOver={event => { if (visual && draggedId && samePhase(stages.findIndex(s => s.id === draggedId), index)) event.preventDefault(); }}
              onDrop={event => { if (visual && draggedId) { event.preventDefault(); editor.moveTo(stages.findIndex(s => s.id === draggedId), index); setDraggedId(undefined); } }}
              onDragEnd={() => setDraggedId(undefined)}
              tabIndex={0}
              aria-current={selected}
                            className={visual ? rowClass + ' tomny-harness-stage-card' : rowClass}
              onClick={() => editor.select(stage.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  editor.select(stage.id);
                }
              }}
            >
              <span className={styles.index}>{index + 1}</span>
              <div className={styles.rowBody}>
                <div className={styles.rowTitle}>
                  <StageIcon name={meta?.icon} />
                  <span className={styles.rowTitleText}>{name}</span>
                </div>
                <div className={styles.rowMeta}>
                                    {t(`conversation.pipeline.phase.${phase}`)}
                  {visual && meta?.packageId && ` · ${meta.packageId}`}
                  {meta?.role === 'guard' &&
                    ` · ${t(meta.authorizedGuard ? 'conversation.pipeline.role.authorized' : 'conversation.pipeline.role.unverified')}`}
                </div>
              </div>
              <div className={styles.rowActions} onClick={(event) => event.stopPropagation()}>
                <Tooltip content={t('conversation.pipeline.moveUp')}>
                  <Button
                    size='mini'
                    type='text'
                    aria-label={t('conversation.pipeline.moveUp')}
                    disabled={visual ? !samePhase(index, arranged[position - 1]?.index ?? -1) : index === 0}
                    icon={<Up theme='outline' size='14' fill='currentColor' />}
                    onClick={() => visual ? editor.moveTo(index, arranged[position - 1]?.index ?? -1) : editor.move(index, -1)}
                  />
                </Tooltip>
                <Tooltip content={t('conversation.pipeline.moveDown')}>
                  <Button
                    size='mini'
                    type='text'
                    aria-label={t('conversation.pipeline.moveDown')}
                    disabled={visual ? !samePhase(index, arranged[position + 1]?.index ?? -1) : index === stages.length - 1}
                    icon={<Down theme='outline' size='14' fill='currentColor' />}
                    onClick={() => visual ? editor.moveTo(index, arranged[position + 1]?.index ?? -1) : editor.move(index, 1)}
                  />
                </Tooltip>
                <Tooltip content={t('conversation.pipeline.duplicate')}>
                  <Button
                    size='mini'
                    type='text'
                    aria-label={t('conversation.pipeline.duplicate')}
                    icon={<Copy theme='outline' size='14' fill='currentColor' />}
                    onClick={() => editor.duplicate(index)}
                  />
                </Tooltip>
                <Tooltip content={t('conversation.pipeline.remove')}>
                  <Button
                    size='mini'
                    type='text'
                    status='danger'
                    aria-label={t('conversation.pipeline.remove')}
                    icon={<Delete theme='outline' size='14' fill='currentColor' />}
                    onClick={() => editor.remove(index)}
                  />
                </Tooltip>
                <Tooltip content={t('conversation.pipeline.enable')}>
                  <Switch
                    size='small'
                    checked={stage.enabled}
                    aria-label={t('conversation.pipeline.enable')}
                    onChange={(checked) => editor.toggle(stage.id, checked)}
                  />
                </Tooltip>
              </div>
                        </div>
            </React.Fragment>
          );
        })}
        {visual && !stages.some(stage => stage.phase === 'post_model') && <>{renderBoundary()}<div className='tomny-harness-endpoint'>{t('conversation.pipeline.phase.post_model')}</div></>}
      </div>

      {editor.warnings.length > 0 && (
        <div className={styles.warnings} role='note'>
          <div className={styles.warningsTitle}>{t('conversation.pipeline.warnings.title')}</div>
          {editor.warnings.map((warning) => (
            <div
              key={warning.kind === 'noGuard' ? 'noGuard' : `retrieve-${warning.stageId}`}
              className={styles.warningLine}
            >
              {warning.kind === 'noGuard'
                ? t('conversation.pipeline.warnings.noGuard')
                : t('conversation.pipeline.warnings.unguardedRetrieve', {
                    stage: editor.stageName(editor.metaById.get(warning.registryId), warning.registryId),
                  })}
            </div>
          ))}
        </div>
      )}

      <div className={styles.addBar}>
        <Select
          allowClear={false}
          value=''
          placeholder={t('conversation.pipeline.addStagePlaceholder')}
          aria-label={t('conversation.pipeline.addStage')}
          onChange={(value: string) => {
            const meta = editor.metaById.get(value);
            if (meta) editor.add(meta);
          }}
        >
          {editor.available.map((meta) => (
            <Select.Option key={meta.id} value={meta.id}>
              {editor.stageName(meta, meta.id)}
            </Select.Option>
          ))}
        </Select>
      </div>
    </div>
  );
};
