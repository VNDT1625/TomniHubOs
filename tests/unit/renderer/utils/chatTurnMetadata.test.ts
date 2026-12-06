import { describe, it, expect } from 'vitest';
import { splitChatMetadata, metadataInstruction } from '@/common/chat/chatTurnMetadata';

const c = { marker: '[[TM-test]]', titleIfNamed: 'New chat', followUps: true };
describe('same-turn chat metadata', () => {
  it('holds every partial marker while streaming without holding the answer', () => {
    const marker = '\n' + c.marker;
    for (let n = 1; n <= marker.length; n++) {
      expect(splitChatMetadata('Hello' + marker.slice(0,n), c).text).toBe('Hello');
    }
    expect(splitChatMetadata('Hello' + marker + '{"title":"x"', c).text).toBe('Hello');
  });
  it('extracts final bounded fields separately', () => {
    expect(splitChatMetadata('Hello\n'+c.marker+'{"title":"Chat title","followUps":["Why?","Why?","More?","Extra"]}',c,true))
      .toEqual({text:'Hello',metadata:{title:'Chat title',followUps:['Why?','More?']}});
  });
  it('preserves ordinary content and allows opting out of suggestions', () => {
    expect(splitChatMetadata('Hello\n',c,true)).toEqual({text:'Hello\n'});
    expect(splitChatMetadata('Hello\n'+c.marker+'{"followUps":[]}',c,true)).toEqual({text:'Hello',metadata:{followUps:[]}});
  });
  it('discards malformed metadata and command-like suggestions', () => {
    expect(splitChatMetadata('Hello\n'+c.marker+'{bad',c,true)).toEqual({text:'Hello'});
    expect(splitChatMetadata('Hello\n'+c.marker+'{"followUps":["/clear","<script>","Explain"]}',c,true))
      .toEqual({text:'Hello',metadata:{followUps:['Explain']}});
  });
  it('only asks for title when it is needed', () => {
    expect(metadataInstruction({...c,titleIfNamed:undefined})).not.toContain('"title"');
    expect(metadataInstruction({...c,followUps:false})).not.toContain('"followUps"');
  });
});
