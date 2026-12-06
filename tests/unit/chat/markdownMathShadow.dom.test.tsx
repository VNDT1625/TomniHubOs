/** @vitest-environment jsdom */
import React from 'react';
import {cleanup,render} from '@testing-library/react';
import {afterEach,describe,it,expect,vi} from 'vitest';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';
import ShadowView from '@/renderer/components/Markdown/ShadowView';
vi.mock('@/common/config/configService',()=>({configService:{get:()=>''}}));
vi.mock('@/renderer/hooks/context/LayoutContext',()=>({useLayoutContext:()=>({isMobile:false})}));
vi.mock('@office-ai/platform',()=>({theme:{Color:{PrimaryColor:'#0284c7'}}}));
afterEach(cleanup);
describe('KaTeX inside the actual chat shadow root',()=>{
 it('renders a single accessible equation with its visual layer and shadow-scoped styling',()=>{
  const expression=String.raw`\Delta v=v_e\ln\left(\frac{m_0}{m_f}\right)`;
  const {container}=render(<ShadowView><div className='markdown-shadow-body'><ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>{'Inline $'+expression+'$\n\n$$\n'+expression+'\n$$'}</ReactMarkdown></div></ShadowView>);
  const root=container.querySelector('.markdown-shadow')!.shadowRoot!;
  expect(root.querySelectorAll('.katex')).toHaveLength(2);
  expect(root.querySelectorAll('.katex-mathml math')).toHaveLength(2);
  expect(root.querySelectorAll('.katex-html[aria-hidden="true"]')).toHaveLength(2);
  expect(root.querySelectorAll('.katex-display')).toHaveLength(1);
  const css=[...root.querySelectorAll('style')].map(s=>s.textContent).join('\n');
  expect(css).toContain('.katex .katex-mathml');
  expect(css).toContain('clip-path:inset(50%)');
  expect(css).toContain('.markdown-shadow-body .katex-display > .katex');
  expect(css).not.toContain('.markdown-shadow-body--compact *');
 });
});
