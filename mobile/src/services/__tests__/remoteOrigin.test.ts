import { remoteOrigin, remoteSocket, parseRemoteQr } from '../remoteOrigin';
import { modelEndpoint } from '../independentChat';
test('remote origin preserves TLS and local compatibility',()=>{
  expect(remoteOrigin('192.168.1.2','25808')).toBe('http://192.168.1.2:25808');
  expect(remoteSocket('https://desktop.example.com','443')).toBe('wss://desktop.example.com');
  expect(()=>remoteOrigin('example.com','80')).toThrow();
  expect(parseRemoteQr('https://desktop.example.com/qr-login?token=abc')?.origin).toBe('https://desktop.example.com');
  expect(parseRemoteQr('http://example.com/qr-login?token=abc')).toBeNull();
});
test('model endpoints only support HTTPS',()=>{
  expect(modelEndpoint('https://api.openai.com/v1')).toBe('https://api.openai.com/v1/chat/completions');
  expect(()=>modelEndpoint('http://example.com/v1')).toThrow();
});
