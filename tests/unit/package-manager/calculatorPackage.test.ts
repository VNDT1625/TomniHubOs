import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const html = readFileSync('store-artifacts/sources/com.tomni.calculator/index.html', 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';

function calculator() {
  const display = { textContent: '' };
  let click: (event: { target: { closest: (tag: string) => { dataset: Record<string, string> } } }) => void = () => {};
  runInNewContext(script, {
    document: {
      getElementById: () => display,
      querySelector: () => ({
        addEventListener: (_event: string, listener: typeof click) => { click = listener; },
      }),
    },
  }, { timeout: 1000 });
  return (tokens: string[]) => {
    for (const token of tokens) {
      const dataset = /^\d$/.test(token) ? { digit: token } : ['+', '-', '*', '/'].includes(token) ? { operator: token } : { action: token };
      click({ target: { closest: () => ({ dataset: dataset as Record<string, string> }) } });
    }
    return display.textContent;
  };
}

describe('Calculator first-party package source', () => {
  it.each([
    [['8', '+', '2', 'equals'], '10'],
    [['8', '-', '2', 'equals'], '6'],
    [['8', '*', '2', 'equals'], '16'],
    [['8', '/', '2', 'equals'], '4'],
    [['8', '/', '0', 'equals'], 'Error'],
    [['2', 'decimal', '5', '+', 'decimal', '5', 'equals'], '3'],
    [['8', 'sign'], '-8'],
  ])('evaluates %j', (tokens, expected) => {
    expect(calculator()(tokens)).toBe(expected);
  });
  it('assigns distinct operator values to all four buttons', () => {
    expect(Array.from(html.matchAll(/data-operator="([^"]+)"/g), match => match[1]).sort()).toEqual(['*', '+', '-', '/']);
  });
});
