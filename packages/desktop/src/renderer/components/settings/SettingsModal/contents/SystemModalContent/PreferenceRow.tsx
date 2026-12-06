/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

/**
 * Preference row component
 * Displays a label and control in a unified horizontal layout
 */
const PreferenceRow: React.FC<{
  label: string;
  children: React.ReactNode;
  description?: string;
}> = ({ label, children, description }) => (
  <div className='settings-preference-row'>
    <div className='settings-preference-row__copy'>
      <div className='settings-preference-row__label'>{label}</div>
      {description && <div className='settings-preference-row__description'>{description}</div>}
    </div>
    <div className='settings-preference-row__control'>{children}</div>
  </div>
);

export default PreferenceRow;
