import React from 'react';

type Props={children:React.ReactNode;fallback:React.ReactNode};
/** Isolate renderer failures, including lazy 3D components, from the rest of chat.
 * A content-derived key on the parent resets the boundary for corrected data.
 */
export default class RichUiErrorBoundary extends React.Component<Props,{failed:boolean}>{
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true};}
 render(){return this.state.failed?this.props.fallback:this.props.children;}
}
