/**
 * Package-local tools of Tomny Blender Support. NOT a Core builtin catalog.
 * The package exposes these only when its signed MCP connection is installed and enabled.
 * Generic operator/RNA tools replace thousands of one-off bpy operators.
 *
 * This catalog is an executable contract, not proof that a Blender add-on is installed.
 * source/server/ must not run arbitrary Python supplied by an agent.
 */
const str = (description, maxLength = 256) => ({ type: 'string', minLength: 1, maxLength, description });
const num = (description, min = -1000000, max = 1000000) => ({
  type: 'number',
  minimum: min,
  maximum: max,
  description,
});
const count = (description, min = 1, max = 100) => ({ type: 'integer', minimum: min, maximum: max, description });

const choice = (description, values) => ({ type: 'string', enum: values, description });
const json = (description) => ({ description, type: ['object', 'array', 'string', 'number', 'boolean', 'null'] });
const obj = (properties, required = [], description) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
  ...(description ? { description } : {}),
});
// Forwarded structured properties are checked against live RNA and a signed policy by the bridge.
const params = (description) => ({ type: 'object', additionalProperties: true, maxProperties: 256, description });
const arr = (description, items, maxItems = 100) => ({ type: 'array', items, maxItems, description });
const spec = (name, description, risk, properties, required = []) =>
  Object.freeze({
    name,
    description,
    risk,
    inputSchema: obj(properties, required),
  });

/** The exact 30 public Blender tools in the optional package. */
export const BLENDER_TOOLS = Object.freeze([
  // Five discover/read tools. Search within Blender, NOT the host's global tools_search.
  spec(
    'ops_search',
    'Search bpy operators in this Blender version; descriptions, policy classes and poll status.',
    'read',
    {
      queries: arr('Free-text searches', str('Search expression'), 6),
      select: arr('Exact bpy operator ids', str('module.operator'), 16),
      limit: count('Maximum returned operators', 1, 100),
      max_bytes: count('Maximum response bytes', 2048, 65536),
    }
  ),
  spec(
    'op_describe',
    'Describe up to eight bpy operators, RNA arguments, enum values and security policy.',
    'read',
    { ids: arr('Exact operator ids', str('module.operator'), 8) },
    ['ids']
  ),
  spec('rna_describe', 'Describe readable/writable properties of an RNA type or resolved data path.', 'read', {
    type: str('RNA type name'),
    path: str('Object property data path', 512),
  }),
  spec(
    'rna_get',
    'Read a bounded Blender RNA value from a structured data path.',
    'read',
    {
      path: str('Allowed RNA data path', 512),
      depth: count('Traversal depth', 1, 4),
      fields: arr('Properties to include', str('Property name', 128), 50),
    },
    ['path']
  ),
  spec(
    'data_query',
    'Query object/mesh/material/collection metadata without Text or secrets.',
    'read',
    {
      collection: choice('Blender collection', [
        'objects',
        'meshes',
        'materials',
        'images',
        'collections',
        'node_groups',
        'cameras',
        'lights',
        'actions',
      ]),
      filter: obj({ name_glob: str('Name glob'), type: str('Data type') }),
      fields: arr('Fields returned', str('Field name', 128), 30),
      limit: count('Page size', 1, 200),
      offset: count('Page offset', 0, 1000000),
    },
    ['collection']
  ),

  // Structured edits. No arbitrary script tool; risky operators require per-argument policy.
  spec(
    'op_call',
    'Run one allowlisted bpy operator in EXEC_DEFAULT using the checked context and parameter policy.',
    'destructive',
    {
      operator: str('module.operator'),
      props: params('Strictly vetted operator properties; validated against live RNA'),
      context: obj({
        mode: str('Blender mode'),
        active: str('Active object'),
        selected: arr('Selected objects', str('Object'), 100),
        area: choice('Editor area', [
          'VIEW_3D',
          'NODE_EDITOR',
          'IMAGE_EDITOR',
          'DOPESHEET_EDITOR',
          'GRAPH_EDITOR',
          'PROPERTIES',
        ]),
      }),
      undo_label: str('Undo label', 120),
    },
    ['operator']
  ),
  spec(
    'prop_set',
    'Set up to 100 validated RNA properties; code/text/secret and unapproved file paths are blocked.',
    'destructive',
    {
      sets: arr(
        'RNA assignments',
        obj({ path: str('RNA path', 512), value: json('New JSON-compatible value') }, ['path', 'value']),
        100
      ),
    },
    ['sets']
  ),
  spec(
    'batch',
    'Execute at most 200 approved structured steps with stop-on-error behavior.',
    'destructive',
    {
      steps: arr(
        'Steps with name and arguments',
        obj({ name: str('Tool name', 64), arguments: params('Bounded step parameters') }, ['name', 'arguments']),
        200
      ),
      on_error: choice('Failure handling', ['stop', 'continue']),
    },
    ['steps']
  ),
  spec(
    'modifier',
    'List, add, configure, reorder, apply or remove object modifiers.',
    'write',
    {
      action: choice('Operation', ['list', 'add', 'set', 'move', 'apply', 'remove']),
      object: str('Object name'),
      name: str('Modifier name'),
      type: str('Modifier type'),
      props: params('RNA-checked modifier properties'),
      index: count('Position', 0, 256),
    },
    ['action', 'object']
  ),
  spec(
    'node_graph',
    'Read or change shader, geometry, world or compositor node graphs via typed graph actions.',
    'write',
    {
      graph: choice('Graph domain', ['shader', 'geometry', 'world', 'compositor']),
      action: choice('Graph action', ['get', 'apply_spec', 'add', 'link', 'unlink', 'set', 'remove', 'layout']),
      owner: str('Object/material/world/scene name'),
      spec: params('Declarative node graph specification'),
    },
    ['graph', 'action']
  ),
  spec(
    'mesh_edit',
    'Edit mesh topology through structured array or bevel/extrude/inset operations with size limits.',
    'write',
    {
      object: str('Mesh object name'),
      action: choice('Mesh operation', [
        'from_arrays',
        'bevel',
        'extrude',
        'inset',
        'merge',
        'normals',
        'triangulate',
        'subdivide',
      ]),
      spec: params('Validated mesh operation parameters'),
    },
    ['object', 'action']
  ),
  spec(
    'uv_edit',
    'Unwrap, pack, mark seams and inspect mesh UV coordinates.',
    'write',
    {
      object: str('Mesh object name'),
      action: choice('UV operation', ['unwrap', 'smart_project', 'pack', 'mark_seams', 'clear_seams', 'get']),
      props: params('Validated UV operation parameters'),
    },
    ['object', 'action']
  ),
  spec(
    'material_edit',
    'Create, assign or edit material and Principled BSDF properties.',
    'write',
    {
      action: choice('Material action', ['list', 'create', 'assign', 'set', 'texture']),
      object: str('Object name'),
      material: str('Material name'),
      props: params('Validated material properties'),
    },
    ['action']
  ),
  spec(
    'anim_edit',
    'Edit keyframes, simple animation curves, constraints and armatures.',
    'write',
    {
      action: choice('Animation action', ['keyframe', 'remove_keyframe', 'action', 'fcurve', 'constraint', 'armature']),
      object: str('Animated object'),
      path: str('RNA property path', 512),
      frame: num('Frame', -100000, 100000),
      spec: params('Validated animation properties'),
    },
    ['action']
  ),
  spec(
    'physics_bake',
    'Configure and bake simulation caches with deadlines and approved data roots.',
    'write',
    {
      object: str('Simulation object'),
      action: choice('Simulation action', ['configure', 'bake', 'free', 'status']),
      domain: choice('Physics type', ['rigid_body', 'cloth', 'fluid', 'particles']),
      props: params('Validated simulation properties'),
    },
    ['object', 'action', 'domain']
  ),
  spec(
    'render_settings',
    'Read or set render engine, resolution, sampling and allowed output paths.',
    'write',
    {
      action: choice('Render action', ['get', 'set']),
      engine: choice('Engine', ['BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT', 'CYCLES', 'BLENDER_WORKBENCH']),
      width: count('Width', 1, 8192),
      height: count('Height', 1, 8192),
      samples: count('Samples', 1, 4096),
      output: str('Path under approved roots', 2048),
    },
    ['action']
  ),
  spec(
    'collection_edit',
    'Create, link, move or hide objects and collections.',
    'write',
    {
      action: choice('Collection action', ['list', 'create', 'link', 'unlink', 'move', 'hide', 'show']),
      collection: str('Collection name'),
      object: str('Object name'),
      target: str('Target collection'),
    },
    ['action']
  ),
  spec(
    'file_export',
    'Export a Blender asset to an approved path; overwrites require separate approval.',
    'destructive',
    {
      format: choice('Export format', ['fbx', 'obj', 'gltf', 'usd', 'stl', 'alembic']),
      path: str('Approved output path', 2048),
      options: params('Format-specific validated options'),
    },
    ['format', 'path']
  ),
  spec(
    'file_import',
    'Import an approved local 3D file, without automatic script execution.',
    'write',
    {
      format: choice('Import format', ['fbx', 'obj', 'gltf', 'usd', 'stl', 'alembic']),
      path: str('Approved input path', 2048),
      options: params('Format-specific validated options'),
    },
    ['format', 'path']
  ),

  // Observation: bounded outputs, no arbitrary file reads.
  spec('viewport_capture', 'Capture up to four bounded viewport images for visual quality checks.', 'read', {
    views: arr('Views', str('front, side, top, or camera'), 4),
    resolution: count('Maximum dimension', 32, 1024),
    shading: choice('Viewport shading', ['SOLID', 'WIREFRAME', 'MATERIAL', 'RENDERED']),
  }),
  spec('render_preview', 'Render a low-resolution sample from a camera, with bounded samples.', 'read', {
    camera: str('Camera object'),
    resolution: count('Maximum dimension', 32, 640),
    samples: count('Render samples', 1, 32),
  }),
  spec('mesh_stats', 'Inspect topology, UV and geometry health using bounded samples.', 'read', {
    objects: arr('Object names', str('Mesh object'), 30),
    max_triangles: count('Sampling cap', 100, 500000),
  }),
  spec('ui_state', 'Read active Blender mode, object, selection, areas, workspace and current frame.', 'read', {}),
  spec('scene_summary', 'Read bounded scene and collection hierarchy for verification.', 'read', {
    max_objects: count('Maximum objects in the summary', 1, 500),
  }),

  // Context controls.
  spec('context_set', 'Change active object, selection, scene frame and Blender mode.', 'write', {
    mode: str('Blender mode'),
    active: str('Active object'),
    selected: arr('Selection', str('Object name'), 200),
    frame: num('Current frame', -100000, 100000),
  }),
  spec('view_set', 'Change viewport framing, camera, shading and projection without modal input.', 'write', {
    camera: str('Camera'),
    focus: str('Object to focus'),
    projection: choice('Projection', ['PERSP', 'ORTHO', 'CAMERA']),
    shading: choice('Shading', ['SOLID', 'WIREFRAME', 'MATERIAL', 'RENDERED']),
  }),

  // Safety and recovery.
  spec('undo_mark', 'Mark a recoverable editing step and return a scene receipt.', 'write', {
    label: str('Undo label', 120),
  }),
  spec(
    'undo_to',
    'Return to a mark created in this same Blender session.',
    'destructive',
    { mark_id: str('Previously returned opaque mark id', 128) },
    ['mark_id']
  ),
  spec('checkpoint_create', 'Save a copy of the current scene inside the connector checkpoint directory.', 'write', {
    label: str('Checkpoint label', 120),
  }),
  spec(
    'checkpoint_restore',
    'Restore a connector-owned checkpoint after destructive-action consent.',
    'destructive',
    { checkpoint_id: str('Connector-issued checkpoint id', 128) },
    ['checkpoint_id']
  ),
]);
export const BLENDER_TOOL_BY_NAME = new Map(BLENDER_TOOLS.map((tool) => [tool.name, tool]));
