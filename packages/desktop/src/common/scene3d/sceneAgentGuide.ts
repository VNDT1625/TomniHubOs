import {ENVIRONMENT_PRESETS,EFFECT_KINDS} from './sceneInteraction';

/** Agent-visible contract for the existing host-owned asset scene. */
export const SCENE_AGENT_GUIDE={
 output:'Emit one fenced tomni-ui JSON: {version:1,blocks:[{type:"scene3d",engine:"assets",...scene}]}. Merge only exact returned asset IDs. No scripts, raw WebGL or external URLs.',
 placement:'Y up. Reviewed/dynamic models are scaled to reference.fitHeight, with the origin at the bottom center. at is the bottom center position; rotation is in degrees; scale is a per-axis multiplier. Use inspectGeometry:true for measured normalized bounds before precise placement. It temporarily downloads/verifies model data and releases its lease; normal search/load stays metadata-only. Do not invent measurements or attachment points.',
 limits:{durationSec:[1,60],assets:24,dynamicAssets:6,positionEachAxis:[-50,50],scaleEachAxis:[0.05,20],keyframes:240,actions:32,camera:12,captions:16,effects:6,environmentFrames:12,guides:12,controls:8},
 keyframes:'[{target:"object",at:0,position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}]. Interpolated transforms; times are seconds in durationSec. Use unique times per target. Physics is separate; do not apply incompatible drivers.',
 actions:'[{at:1,kind:"annotate",target:"object",text:"Explanation"}]; kinds release, highlight, annotate, impulse. Release/impulse require a compatible physics body.',
 camera:'[{at:0,mode:"orbit",yawDeg:35,pitchDeg:20,distance:5},{at:2,mode:"follow",target:"object",yawDeg:35,pitchDeg:20,distance:8}]. Modes orbit, follow, lookAt, top; distance 2..40, pitch -10..85.',
 environment:{presets:ENVIRONMENT_PRESETS,example:{preset:'launchpad',grid:false,axes:false},timelineExample:[{at:0,preset:'launchpad',light:0.8},{at:2,preset:'space',light:1.1}],lightRange:[0.2,2]},
 effects:{kinds:EFFECT_KINDS,example:[{id:'exhaust',kind:'flame',target:'object',at:0.5,until:3,position:[0,-0.1,0],intensity:1.5},{id:'plume',kind:'smoke',at:0.5,until:4,position:[0,0,0],intensity:1}],note:'target attaches to local instance coordinates, not automatically to a nozzle. Omit target for world position. Intensity 0.1..2; effects are illustrative, not combustion/CFD.'},
 captions:'[{at:0,text:"Prepare",narration:"Optional narration"}]. Use fallbackText to explain the scenario if assets cannot load.',
 guides:'[{id:"part1",at:0,target:"object",anchor:[0.5,0.8,0.5],title:"Part",text:"Explanation"}]. Anchor normalized 0..1 within loaded bounds.',
 staging:'Only move physically separate, verified assets independently. A single GLB mesh is not a set of separable rocket stages. If individual sourced stages are missing, keep the full rocket and explain separation with captions or a schematic explicitly labeled as such.',
} as const;
