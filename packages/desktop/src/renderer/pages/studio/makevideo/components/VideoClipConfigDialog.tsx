/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Stores only clip duration; provider/model/credentials are Main-owned in Settings > Media Models. */
import { Modal, Select } from '@arco-design/web-react';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VideoClipConfig } from '../makeVideoClient';

type VideoClipConfigDialogProps = {
  visible: boolean;
  config: VideoClipConfig;
  onCancel: () => void;
  onSave: (config: VideoClipConfig) => void;
};

const VideoClipConfigDialog: React.FC<VideoClipConfigDialogProps> = ({ visible, config, onCancel, onSave }) => {
  const { t } = useTranslation();
  const [duration, setDuration] = useState<5 | 10>(config.duration ?? 5);

  useEffect(() => setDuration(config.duration ?? 5), [config.duration, visible]);

  const handleOk = (): void => onSave({ duration });

  return (
    <Modal
      title={t('makeVideo.videoClipConfig.title')}
      visible={visible}
      onCancel={onCancel}
      onOk={handleOk}
      okText={t('makeVideo.videoClipConfig.save')}
      cancelText={t('makeVideo.videoClipConfig.cancel')}
      unmountOnExit
    >
      <div className='flex flex-col gap-14px'>
        <p className='text-12px text-t-secondary'>
          {t('makeVideo.videoClipConfig.mediaDefaultNotice', {
            defaultValue:
              'Video provider and model are selected in Settings → Media Models. This panel stores only clip duration; provider credentials and URLs remain in Main.',
          })}
        </p>
        <label className='flex flex-col gap-4px'>
          <span className='text-13px text-t-secondary font-[500]'>{t('makeVideo.videoClipConfig.duration')}</span>
          <Select value={duration} onChange={(value) => setDuration(value as 5 | 10)}>
            <Select.Option value={5}>5s</Select.Option>
            <Select.Option value={10}>10s</Select.Option>
          </Select>
        </label>
      </div>
    </Modal>
  );
};

export default VideoClipConfigDialog;
