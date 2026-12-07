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
/** First bounded guard only. It is not a sandbox, symbol checker or general security proof. */
export function assertHarnessAstChange(file:string,before:string,after:string):void{
  if(!isAstGuardSource(file))return;
  const prior=parse(file,before),candidate=parse(file,after);
  if(candidate.diagnostics.length)throw Error('HARNESS_AST_SYNTAX_INVALID');
  const allowed=prohibited(prior.tree);
  for(const [key,count] of prohibited(candidate.tree)){
    if(count>(allowed.get(key)??0))throw Error('HARNESS_AST_FORBIDDEN_DYNAMIC_CODE');
  }
}
