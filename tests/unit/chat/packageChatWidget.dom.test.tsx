import React from 'react';
import {cleanup,render,screen,waitFor,act} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {PackageChatWidget} from '@/renderer/components/Markdown/richUi/PackageChatWidget';
const state=vi.hoisted(()=>({list:vi.fn(),onChange:vi.fn(),unsubscribe:vi.fn()}));
vi.mock('@/renderer/pages/hub/packageClient',()=>({packageClient:{list:state.list,onContributionsChanged:state.onChange}}));
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(key:string,options?:{defaultValue?:string})=>options?.defaultValue??key})}));
const manifest={id:'com.example.demo',version:'1.0.0',artifact:{},contributions:{version:1,chatWidgets:[{id:'inventory',title:'Inventory',apiVersion:1,mode:'table'}]}};
const listing={state:'installed',enabled:true,compatible:true,revoked:false,installedManifest:manifest,manifest,installedPublicationReview:{},installedVersion:'1.0.0',installedTrust:'signed-store'};
afterEach(()=>{cleanup();vi.clearAllMocks();});
describe('package chat widget host',()=>{
 it('renders an installed preset and removes it immediately when revoked',async()=>{
   let refresh=()=>{};
   state.onChange.mockImplementation((cb:()=>void)=>{refresh=cb;return state.unsubscribe;});
   state.list.mockResolvedValue([listing]);
   const result=render(<PackageChatWidget widgetKey="com.example.demo/inventory" data='{"count":3,"stock":5}' fallbackText="Equivalent text"/>);
   expect(screen.getByTestId('package-chat-widget-fallback')).toBeInTheDocument();
   expect(await screen.findByTestId('package-chat-widget')).toBeInTheDocument();
   expect(screen.getByText('3')).toBeInTheDocument();
   state.list.mockResolvedValue([{...listing,revoked:true}]);
   await act(async()=>{refresh();});
   await waitFor(()=>expect(screen.getByTestId('package-chat-widget-fallback')).toBeInTheDocument());
   expect(screen.queryByTestId('package-chat-widget')).toBeNull();
   result.unmount();
   expect(state.unsubscribe).toHaveBeenCalled();
 });
});
