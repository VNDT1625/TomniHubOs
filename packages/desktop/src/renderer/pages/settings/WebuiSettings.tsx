/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useSearchParams } from 'react-router-dom';

import WebuiModalContent from '@/renderer/components/settings/SettingsModal/contents/WebuiModalContent';
import SettingsPageWrapper from './components/SettingsPageWrapper';

const WebuiSettings: React.FC = () => {
    const [params] = useSearchParams();
  return (
    <SettingsPageWrapper>
      <WebuiModalContent initialTab={params.get('tab') === 'mcp' ? 'mcp' : 'webui'} />
    </SettingsPageWrapper>
  );
};

export default WebuiSettings;
