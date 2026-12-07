import ts from 'typescript';

const MAX_BYTES=2_000_000;
export const isAstGuardSource=(file:string)=>/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file);
const parse=(file:string,source:string)=>{
  if(Buffer.byteLength(source,'utf8')>MAX_BYTES)throw Error('HARNESS_AST_SIZE_LIMIT');
  const tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);
  const diagnostics=(tree as ts.SourceFile & {parseDiagnostics:readonly ts.Diagnostic[]}).parseDiagnostics;
  return {tree,diagnostics};
};
const dynamicCode=(expr:ts.Expression):boolean=>{
  while(ts.isParenthesizedExpression(expr)||ts.isAsExpression(expr)||ts.isNonNullExpression(expr))expr=expr.expression;
  if(ts.isIdentifier(expr))return ['eval','Function'].includes(expr.text);
  if(ts.isPropertyAccessExpression(expr))return ['eval','Function'].includes(expr.name.text);
  if(ts.isElementAccessExpression(expr)&&expr.argumentExpression&&ts.isStringLiteralLike(expr.argumentExpression))
    return ['eval','Function'].includes(expr.argumentExpression.text);
  return false;
};
function prohibited(tree:ts.SourceFile){
  const found=new Map<string,number>();
  const visit=(node:ts.Node)=>{
    if((ts.isCallExpression(node)||ts.isNewExpression(node))&&dynamicCode(node.expression)){
      const key=node.getText(tree);
      found.set(key,(found.get(key)??0)+1);
    }
    ts.forEachChild(node,visit);
  };
  visit(tree);return found;
}
const testSource=(file:string)=>/(?:^|[\\/])(?:tests?|__tests__)(?:[\\/])|\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(file);
function testGuards(tree:ts.SourceFile){
  const assertions=new Map<string,number>();
  const disabled=new Map<string,number>();
  const add=(map:Map<string,number>,key:string)=>map.set(key,(map.get(key)??0)+1);
  const root=(expr:ts.Expression):string|undefined=>{
    if(ts.isIdentifier(expr))return expr.text;
    if(ts.isCallExpression(expr))return root(expr.expression);
    if(ts.isPropertyAccessExpression(expr)||ts.isElementAccessExpression(expr))return root(expr.expression);
    return undefined;
  };
  const visit=(node:ts.Node)=>{
    if(ts.isCallExpression(node)){
      const name=root(node.expression);
      const expression=node.expression;
      // Record complete assertion calls, not only the expect(...) prefix.
      if(name==='expect'||name==='assert')add(assertions,node.getText(tree));
      if(ts.isPropertyAccessExpression(expression)||ts.isElementAccessExpression(expression)){
        const prop=ts.isPropertyAccessExpression(expression)?expression.name.text:
          expression.argumentExpression&&ts.isStringLiteralLike(expression.argumentExpression)?expression.argumentExpression.text:undefined;
        if(name&&['test','it','describe','suite'].includes(name)&&prop&&['skip','todo','only','fails','skipIf','runIf','concurrent'].includes(prop))
          add(disabled,node.getText(tree));
      }
    }
    ts.forEachChild(node,visit);
  };
  visit(tree);return {assertions,disabled};
}
/** Bounded source guard; not a sandbox or a complete security/type proof. */
export function assertHarnessAstChange(file:string,before:string,after:string):void{
  if(!isAstGuardSource(file))return;
  const prior=parse(file,before),candidate=parse(file,after);
  if(candidate.diagnostics.length)throw Error('HARNESS_AST_SYNTAX_INVALID');
    if(testSource(file)){
    const oldTests=testGuards(prior.tree),newTests=testGuards(candidate.tree);
    for(const [key,count] of oldTests.assertions)
      if((newTests.assertions.get(key)??0)<count)throw Error('HARNESS_TEST_LOCK_ASSERTION_CHANGED');
    for(const [key,count] of newTests.disabled)
      if(count>(oldTests.disabled.get(key)??0))throw Error('HARNESS_TEST_LOCK_EXECUTION_CHANGED');
  }
  const allowed=prohibited(prior.tree);
  for(const [key,count] of prohibited(candidate.tree)){
    if(count>(allowed.get(key)??0))throw Error('HARNESS_AST_FORBIDDEN_DYNAMIC_CODE');
  }
}
