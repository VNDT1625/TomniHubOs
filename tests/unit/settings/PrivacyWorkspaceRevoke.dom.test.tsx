import React from 'react';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const forget=vi.hoisted(()=>vi.fn());
vi.mock('@/common',()=>({ipcBridge:{systemSettings:{forgetRememberedWorkspace:{invoke:forget}}}}));
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(k:string)=>k})}));
vi.mock('@/renderer/pages/settings/components/SettingsPageWrapper',()=>({default:({children}:{children:React.ReactNode})=><div>{children}</div>}));
import PrivacySecuritySettings from '@/renderer/pages/settings/PrivacySecuritySettings';
import {getApprovedWorkspaces,rememberApprovedWorkspace} from '@/renderer/components/workspace/workspaceApprovals';
const folder='C:/fixture/revoke-only';
describe('Privacy remembered workspace removal',()=>{
 beforeEach(()=>{localStorage.clear();forget.mockReset();rememberApprovedWorkspace(folder);});
 afterEach(()=>{cleanup();vi.restoreAllMocks();localStorage.clear();});
 it('retains the row on backend failure, reports error and retries successfully',async()=>{
   forget.mockRejectedValueOnce(Error('fixture failure')).mockResolvedValueOnce(undefined);
   render(<PrivacySecuritySettings/>);
   fireEvent.click(screen.getByRole('button',{name:'settings.revoke'}));
   await screen.findByText('settings.privacySecuritySettings.revokeFailed');
   expect(getApprovedWorkspaces()).toHaveLength(1);
   expect(screen.getByText(folder)).toBeTruthy();
   fireEvent.click(screen.getByRole('button',{name:'settings.revoke'}));
   await waitFor(()=>expect(screen.queryByText(folder)).toBeNull());
   expect(getApprovedWorkspaces()).toEqual([]);
   expect(forget).toHaveBeenCalledTimes(2);
 });
 it('does not claim local removal if browser persistence fails',async()=>{
   forget.mockResolvedValue(undefined);
   render(<PrivacySecuritySettings/>);
   vi.spyOn(Storage.prototype,'setItem').mockImplementationOnce(()=>{throw Error('fixture storage');});
   fireEvent.click(screen.getByRole('button',{name:'settings.revoke'}));
   await screen.findByText('settings.privacySecuritySettings.revokeFailed');
   expect(screen.getByText(folder)).toBeTruthy();
   expect(getApprovedWorkspaces()).toHaveLength(1);
 });
});