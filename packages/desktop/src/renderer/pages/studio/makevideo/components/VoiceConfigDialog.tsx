/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Stores only the voice preference; provider/model/credentials are Main-owned in Settings > Media Models. */
import { Input, Modal } from '@arco-design/web-react';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VoiceConfig } from '../makeVideoClient';

type VoiceConfigDialogProps = {
  visible: boolean;
  config: VoiceConfig;
  onCancel: () => void;
  onSave: (config: VoiceConfig) => void;
};

const VoiceConfigDialog: React.FC<VoiceConfigDialogProps> = ({ visible, config, onCancel, onSave }) => {
  const { t } = useTranslation();
  const [voiceId, setVoiceId] = useState(config.voiceId || 'alloy');

  useEffect(() => setVoiceId(config.voiceId || 'alloy'), [config.voiceId, visible]);

  const handleOk = (): void => onSave({ voiceId: voiceId.trim() });

  return (
    <Modal
      title={t('makeVideo.voiceConfig.title')}
      visible={visible}
      onCancel={onCancel}
      onOk={handleOk}
      okText={t('makeVideo.voiceConfig.save')}
      cancelText={t('makeVideo.voiceConfig.cancel')}
      unmountOnExit
    >
      <div className='flex flex-col gap-14px'>
        <p className='text-12px text-t-secondary'>
          {t('makeVideo.voiceConfig.mediaDefaultNotice', {
            defaultValue:
              'TTS provider and model come from Settings → Media Models. This field stores only a voice name or ID; provider credentials are never stored here.',
          })}
        </p>
        <label className='flex flex-col gap-4px'>
          <span className='text-13px text-t-secondary font-[500]'>{t('makeVideo.voiceConfig.voice')}</span>
          <Input value={voiceId} onChange={setVoiceId} placeholder='alloy or a provider voice ID' />
        </label>
      </div>
    </Modal>
  );
};

export default VoiceConfigDialog;
