import React from 'react';
import {render,screen,cleanup} from '@testing-library/react';
import {afterEach,describe,it,expect,vi} from 'vitest';
import RichUiErrorBoundary from '@/renderer/components/Markdown/richUi/RichUiErrorBoundary';
const Broken=()=>{throw Error('fixture render failure');};
describe('Rich UI render isolation',()=>{
 afterEach(()=>{cleanup();vi.restoreAllMocks();});
 it('isolates an exception and recovers on corrected content',()=>{
  vi.spyOn(console,'error').mockImplementation(()=>{});
  const v=render(<><RichUiErrorBoundary key='a' fallback={<p>Safe fallback</p>}><Broken/></RichUiErrorBoundary><p>Other block</p></>);
  expect(screen.getByText('Safe fallback')).toBeTruthy();
  expect(screen.getByText('Other block')).toBeTruthy();
  v.rerender(<><RichUiErrorBoundary key='b' fallback={<p>Safe fallback</p>}><p>Corrected block</p></RichUiErrorBoundary><p>Other block</p></>);
  expect(screen.getByText('Corrected block')).toBeTruthy();
  expect(screen.queryByText('Safe fallback')).toBeNull();
 });
});