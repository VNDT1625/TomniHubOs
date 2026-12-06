import React from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import {describe,it,expect,vi} from 'vitest';
vi.mock('@/renderer/utils/platform',()=>({resolveBackendAssetUrl:(s:string)=>s,resolveExtensionAssetUrl:(s:string)=>s}));
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(k:string)=>k})}));
import AgentCard from '@/renderer/pages/settings/AgentSettings/AgentCard';
import AgentIdentityAvatar,{agentAvatarKind} from '@/renderer/pages/settings/AgentSettings/AgentIdentityAvatar';
import {getAgentLogo} from '@/renderer/utils/model/agentLogo';
describe('Agent settings avatar',()=>{
 it('renders emoji as text and custom URL as an image, with fallback after failure',()=>{
   const props={type:'custom' as const,agent:{id:'fixture',name:'Fixture',enabled:true,icon:'🤖'},onGoToChat:vi.fn(),onEdit:vi.fn(),onDelete:vi.fn(),onToggle:vi.fn()};
   const view=render(<AgentCard {...props}/>);
   expect(screen.getByRole('img',{name:'Fixture'})).toHaveTextContent('🤖');
   view.rerender(<AgentCard {...props} agent={{...props.agent,icon:'https://example.invalid/avatar.png'}}/>);
   const img=screen.getByAltText('Fixture');
   expect(img).toHaveAttribute('src','https://example.invalid/avatar.png');
   fireEvent.error(img);
   expect(screen.getByTestId('agent-avatar-fallback')).toBeTruthy();
   view.rerender(<AgentCard {...props} agent={{...props.agent,icon:'https://example.invalid/new.png'}}/>);
   expect(screen.getByAltText('Fixture')).toBeTruthy();
 });
 it('rejects local files, non-image data and unsafe schemes; recognizes the Tomny agent alias',()=>{
   for(const s of ['file:///C:/private.txt','javascript:alert(1)','data:text/html;base64,AAAA','//example.invalid/a.png']) expect(agentAvatarKind(s)).toBe('fallback');
   expect(getAgentLogo('tomnyagentic')).toBe(getAgentLogo('tomny-agentic'));
      expect(getAgentLogo('tomnyagentic')).toBeTruthy();
   const {unmount}=render(<AgentCard type='detected' agent={{name:'Tomny',agent_type:'tomnyagentic'}} onGoToChat={vi.fn()}/>);
   expect(screen.getByAltText('Tomny Agentic')).toHaveAttribute('src',getAgentLogo('tomnyagentic'));
   unmount();
   render(<AgentIdentityAvatar name='Unsafe' value='file:///C:/private.txt'/>);
   expect(screen.queryByAltText('Unsafe')).toBeNull();
 });
});