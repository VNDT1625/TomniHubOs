"""Typed Blender mutation tools. Never evaluate Python from model-controlled values."""
import base64
import os
import tempfile
import uuid
import re
from . import advanced, capture


def err(code):
    from .operations import ToolError
    raise ToolError(code)


def bounded_props(props, allowed=None):
    if not isinstance(props, dict) or len(props) > 128:
        err("BAD_REQUEST")
    if allowed is not None and not set(props).issubset(allowed):
        err("POLICY_BLOCKED")
    if any(not isinstance(k, str) or k.startswith("_") or "__" in k for k in props):
        err("POLICY_BLOCKED")
    return props


def set_rna(obj, values):
    props = bounded_props(values)
    for key, value in props.items():
        if any(x in key.lower() for x in ("driver", "script", "python", "filepath", "directory", "command")):
            err("POLICY_BLOCKED")
        descriptor = obj.bl_rna.properties.get(key)
        if descriptor is None:
            err("UNKNOWN_PROPERTY")
        if descriptor.is_readonly or descriptor.type in ("POINTER", "COLLECTION"):
            err("READ_ONLY_PROPERTY")
        if descriptor.subtype in ("FILE_PATH", "DIR_PATH", "FILE_NAME"):
            err("PATH_DENIED")
        if not isinstance(value, (str, int, float, bool, list, tuple)):
            err("BAD_REQUEST")
        try:
            setattr(obj, key, value)
        except (AttributeError, TypeError, ValueError):
            err("OUT_OF_RANGE")


def operator(engine, identifier, props=None):
    return engine.op_call({"operator": identifier, "props": bounded_props(props or {})})


def selected(engine, name):
    ob = engine.bpy.data.objects.get(name)
    if ob is None:
        err("OP_NOT_FOUND")
    for selected_obj in engine.bpy.context.selected_objects:
        selected_obj.select_set(False)
    ob.hide_set(False)
    ob.select_set(True)
    engine.bpy.context.view_layer.objects.active = ob
    return ob


def modifier(engine, args):
    from .operations import member
    ob = member(engine.bpy.data.objects, args.get("object"))
    act = args.get("action")
    mods = ob.modifiers
    if act == "list":
        return {"items": [{"name": m.name, "type": m.type} for m in list(mods)[:100]]}
    if act == "add":
        kind = args.get("type")
        if not isinstance(kind, str) or not re.fullmatch(r"[A-Z_]{2,35}", kind):
            err("BAD_REQUEST")
        try:
            m = mods.new(args.get("name", kind), kind)
        except (TypeError, RuntimeError):
            err("OP_ERROR")
        set_rna(m, args.get("props") or {})
    else:
        from .operations import member as get
        m = get(mods, args.get("name"))
        if act == "set":
            set_rna(m, args.get("props") or {})
        elif act in ("apply", "remove", "move"):
            if act == "remove":
                mods.remove(m)
            else:
                selected(engine, ob.name)
                if act == "apply":
                    operator(engine, "object.modifier_apply", {"modifier": m.name})
                else:
                    operator(engine, "object.modifier_move_to_index",
                             {"modifier": m.name, "index": args.get("index", 0)})
        else:
            err("BAD_REQUEST")
    engine.revision += 1
    return {"object": ob.name, "modifiers": [{"name": x.name, "type": x.type} for x in mods][:100]}


def node_graph(engine, args):
    domain = args.get("graph")
    act = args.get("action")
    b = engine.bpy
    owner = args.get("owner")
    if domain == "shader":
        mat = b.data.materials.get(owner)
        if mat is None:
            err("OP_NOT_FOUND")
        if act == "get" and not mat.use_nodes:
            return {"nodes": [], "links": []}
        if act != "get":
            mat.use_nodes = True
        tree = mat.node_tree
    elif domain == "world":
        world_name = owner if owner else (b.context.scene.world.name if b.context.scene.world else "")
        world = b.data.worlds.get(world_name)
        if world is None:
            err("OP_NOT_FOUND")
        if act == "get" and not world.use_nodes:
            return {"nodes": [], "links": []}
        if act != "get":
            world.use_nodes = True
        tree = world.node_tree
    elif domain == "geometry":
        tree = b.data.node_groups.get(owner)
    elif domain == "compositor":
        if act == "get" and not b.context.scene.use_nodes:
            return {"nodes": [], "links": []}
        if act != "get":
            b.context.scene.use_nodes = True
        tree = b.context.scene.node_tree
    else:
        err("BAD_REQUEST")
    if tree is None:
        err("OP_NOT_FOUND")
    if act == "get":
        return {"nodes": [{"name": n.name, "type": n.bl_idname} for n in tree.nodes][:150],
                "links": [{"from": l.from_node.name, "to": l.to_node.name}
                          for l in tree.links][:250]}
    if act in ("apply_spec", "layout"):
        return advanced.node_graph_advanced(engine, domain, tree, act, args.get("spec") or {})
    spec = bounded_props(args.get("spec") or {})
    if act == "add":
        kind = spec.get("type")
        if not isinstance(kind, str) or not re.fullmatch(r"(ShaderNode|GeometryNode|CompositorNode|Node)[A-Za-z0-9_]{1,80}", kind):
            err("POLICY_BLOCKED")
        kind = advanced._node_type(domain, kind)
        node = tree.nodes.new(kind)
        if isinstance(spec.get("name"), str):
            node.name = spec["name"][:100]
    elif act in ("link", "unlink"):
        src, target = tree.nodes.get(spec.get("from")), tree.nodes.get(spec.get("to"))
        if src is None or target is None:
            err("OP_NOT_FOUND")
        out_index, in_index = spec.get("output", 0), spec.get("input", 0)
        if not isinstance(out_index, int) or not isinstance(in_index, int) or not (0 <= out_index < 64 and 0 <= in_index < 64):
            err("BAD_REQUEST")
        if act == "link":
            tree.links.new(src.outputs[out_index], target.inputs[in_index])
        else:
            for l in list(tree.links):
                if l.from_socket == src.outputs[out_index] and l.to_socket == target.inputs[in_index]:
                    tree.links.remove(l)
    elif act == "set":
        node = tree.nodes.get(spec.get("name"))
        if node is None:
            err("OP_NOT_FOUND")
        idx = spec.get("input", 0)
        if not isinstance(idx, int) or idx < 0 or idx >= len(node.inputs):
            err("UNKNOWN_SOCKET")
        socket = node.inputs[idx]
        if not hasattr(socket, "default_value"):
            err("UNKNOWN_SOCKET")
        if not advanced._socket_value(spec.get("value")):
            err("BAD_REQUEST")
        socket.default_value = spec["value"]
    elif act == "remove":
        node = tree.nodes.get(spec.get("name"))
        if node is None:
            err("OP_NOT_FOUND")
        tree.nodes.remove(node)
    else:
        err("POLICY_BLOCKED")  # apply_spec/layout need a full validated schema
    engine.revision += 1
    return {"updated": True, "nodes": len(tree.nodes)}


def mesh_edit(engine, args):
    from .operations import member
    ob = member(engine.bpy.data.objects, args.get("object"))
    if ob.type != "MESH":
        err("BAD_REQUEST")
    act = args.get("action")
    spec = bounded_props(args.get("spec") or {})
    if act == "from_arrays":
        if set(spec) - {"vertices", "edges", "faces"}:
            err("POLICY_BLOCKED")
        verts = spec.get("vertices", [])
        edges = spec.get("edges", [])
        faces = spec.get("faces", [])
        if not isinstance(verts, list) or not isinstance(edges, list) or not isinstance(faces, list):
            err("BAD_REQUEST")
        if len(verts) > 100000 or len(faces) > 100000 or len(edges) > 300000:
            err("SIZE_LIMIT")
        if any(not isinstance(p, list) or len(p) != 3 or
               any(not isinstance(v, (int, float)) or abs(v) > 1000000 for v in p) for p in verts):
            err("BAD_REQUEST")
        if any(not isinstance(p, list) or len(p) < 3 or len(p) > 100 or
               any(not isinstance(v, int) or v < 0 or v >= len(verts) for v in p) for p in faces):
            err("BAD_REQUEST")
        if any(not isinstance(p, list) or len(p) != 2 or
               any(not isinstance(v, int) or v < 0 or v >= len(verts) for v in p) for p in edges):
            err("BAD_REQUEST")
        mesh = ob.data
        mesh.clear_geometry()
        mesh.from_pydata(verts, edges, faces)
        mesh.update()
        engine.revision += 1
        return {"vertices": len(mesh.vertices), "faces": len(mesh.polygons)}
    if act not in ("subdivide", "triangulate", "merge", "normals", "bevel", "extrude", "inset"):
        err("BAD_REQUEST")
    selected(engine, ob.name)
    if engine.bpy.context.mode != "OBJECT":
        err("OP_POLL_FAILED")
    operator(engine, "object.mode_set", {"mode": "EDIT"})
    try:
        operator(engine, "mesh.select_all", {"action": "SELECT"})
        if act == "subdivide":
            result = operator(engine, "mesh.subdivide", {"number_cuts": max(1, min(int(spec.get("cuts", 1)), 8))})
        elif act == "triangulate":
            result = operator(engine, "mesh.quads_convert_to_tris")
        elif act == "merge":
            result = operator(engine, "mesh.remove_doubles", {"threshold": float(spec.get("threshold", .0001))})
        elif act == "normals":
            result = operator(engine, "mesh.normals_make_consistent", {"inside": False})
        elif act == "bevel":
            result = operator(engine, "mesh.bevel", {"offset": float(spec.get("offset", .05)),
                                                    "segments": max(1, min(int(spec.get("segments", 1)), 12))})
        elif act == "extrude":
            result = operator(engine, "mesh.extrude_region_move",
                              {"TRANSFORM_OT_translate": {"value": spec.get("value", [0, 0, 1])}})
        elif act == "inset":
            result = operator(engine, "mesh.inset", {"thickness": float(spec.get("thickness", .1))})
        else:
            err("BAD_REQUEST")
    finally:
        operator(engine, "object.mode_set", {"mode": "OBJECT"})
    return result


def uv_edit(engine, args):
    ob = selected(engine, args.get("object"))
    if ob.type != "MESH":
        err("BAD_REQUEST")
    act = args.get("action")
    if act == "get":
        return {"uv_layers": [layer.name for layer in ob.data.uv_layers][:30]}
    if act not in ("unwrap", "smart_project", "pack", "mark_seams", "clear_seams"):
        err("BAD_REQUEST")
    operator(engine, "object.mode_set", {"mode": "EDIT"})
    try:
        operator(engine, "mesh.select_all", {"action": "SELECT"})
        ids = {"unwrap": "uv.unwrap", "smart_project": "uv.smart_project",
               "pack": "uv.pack_islands", "mark_seams": "mesh.mark_seam",
               "clear_seams": "mesh.mark_seam"}
        props = {"clear": True} if act == "clear_seams" else {}
        result = operator(engine, ids[act], props)
    finally:
        operator(engine, "object.mode_set", {"mode": "OBJECT"})
    return result


def material_edit(engine, args):
    b = engine.bpy
    act = args.get("action")
    if act == "list":
        return {"materials": [m.name for m in list(b.data.materials)[:200]]}
    name = args.get("material")
    if not isinstance(name, str):
        err("BAD_REQUEST")
    if act == "create":
        material = b.data.materials.new(name)
        material.use_nodes = True
    else:
        material = b.data.materials.get(name)
        if material is None:
            err("OP_NOT_FOUND")
    if act == "assign":
        ob = b.data.objects.get(args.get("object"))
        if ob is None or ob.type != "MESH":
            err("OP_NOT_FOUND")
        ob.data.materials.append(material)
    elif act == "set":
        allowed = {"diffuse_color", "metallic", "roughness", "use_nodes", "blend_method"}
        set_rna(material, bounded_props(args.get("props") or {}, allowed))
    elif act == "texture":
        return advanced.material_texture(engine, material, args.get("props") or {})
    elif act != "create":
        err("BAD_REQUEST")
    engine.revision += 1
    return {"material": material.name, "action": act}


def anim_edit(engine, args):
    act = args.get("action")
    if act == "armature":
        return advanced.armature_create(engine, args.get("spec") or {})
    ob = selected(engine, args.get("object"))
    p = args.get("path")
    if act in ("keyframe", "remove_keyframe"):
        if p not in ("location", "rotation_euler", "scale", "hide_render"):
            err("POLICY_BLOCKED")
        frame = int(args.get("frame", engine.bpy.context.scene.frame_current))
        if act == "keyframe":
            ob.keyframe_insert(data_path=p, frame=frame)
        else:
            ob.keyframe_delete(data_path=p, frame=frame)
    elif act == "action":
        return advanced.animate_action(engine, ob, args.get("spec") or {})
    elif act == "fcurve":
        return advanced.animate_fcurve(engine, ob, p, args.get("frame", engine.bpy.context.scene.frame_current), args.get("spec") or {})
    elif act == "constraint":
        spec = bounded_props(args.get("spec") or {}, {"type", "name"})
        kind = spec.get("type")
        if kind not in ("COPY_LOCATION", "COPY_ROTATION", "LIMIT_LOCATION", "LIMIT_ROTATION", "TRACK_TO"):
            err("POLICY_BLOCKED")
        constraint = ob.constraints.new(kind)
        if spec.get("name"):
            constraint.name = spec["name"][:100]
    else:
        err("POLICY_BLOCKED")
    engine.revision += 1
    return {"object": ob.name, "action": act}


def physics_bake(engine, args):
    from .operations import require_keys
    require_keys(args, ("object", "action", "domain", "props"), ("object", "action", "domain"))
    bpy = engine.bpy
    ob = bpy.data.objects.get(args["object"])
    if ob is None:
        err("OP_NOT_FOUND")
    act, domain = args["action"], args["domain"]
    if domain not in ("rigid_body", "cloth", "fluid", "particles"):
        err("BAD_REQUEST")
    modifiers = getattr(ob, "modifiers", [])
    def find(kind):
        return next((mod for mod in modifiers if mod.type == kind), None)
    if act == "status":
        if domain == "rigid_body":
            body = getattr(ob, "rigid_body", None)
            return {"object": ob.name, "domain": domain, "configured": body is not None,
                    "body_type": body.type if body is not None else None}
        return {"object": ob.name, "domain": domain,
                "configured": find({"cloth": "CLOTH", "fluid": "FLUID", "particles": "PARTICLE_SYSTEM"}[domain]) is not None}
    if act in ("bake", "free"):
        # Cache paths and cancellation semantics differ across 3.6, 4.2 and 5.x.
        # Never invoke an untested potentially destructive cache operation.
        err("POLICY_BLOCKED")
    if act != "configure" or getattr(ob, "type", None) != "MESH":
        err("BAD_REQUEST")
    props = bounded_props(args.get("props") or {})
    if bpy.context.mode != "OBJECT":
        err("OP_POLL_FAILED")
    if domain == "rigid_body":
        permitted = {"type", "mass", "friction", "restitution", "kinematic"}
        if set(props) - permitted:
            err("POLICY_BLOCKED")
        body = getattr(ob, "rigid_body", None)
        if body is None:
            selected(engine, ob.name)
            operator(engine, "rigidbody.object_add")
            body = ob.rigid_body
        if body is None:
            err("OP_ERROR")
        settings = {key: val for key, val in props.items() if key != "kinematic"}
        if "type" in settings and settings["type"] not in ("ACTIVE", "PASSIVE"):
            err("BAD_REQUEST")
        set_rna(body, settings)
        if "kinematic" in props:
            set_rna(body, {"kinematic": props["kinematic"]})
    elif domain == "cloth":
        permitted = {"quality", "mass", "air_damping"}
        if set(props) - permitted:
            err("POLICY_BLOCKED")
        cloth = find("CLOTH")
        if cloth is None:
            cloth = ob.modifiers.new("Tomny Cloth", "CLOTH")
        set_rna(cloth.settings, props)
    elif domain == "fluid":
        permitted = {"fluid_type"}
        if set(props) - permitted:
            err("POLICY_BLOCKED")
        fluid_type = props.get("fluid_type", "FLOW")
        if fluid_type not in ("FLOW", "EFFECTOR", "DOMAIN"):
            err("BAD_REQUEST")
        fluid = find("FLUID")
        if fluid is None:
            fluid = ob.modifiers.new("Tomny Fluid", "FLUID")
        set_rna(fluid, {"fluid_type": fluid_type})
        # Cache paths and domain-specific settings are intentionally not inferred.
    else:
        err("UNSUPPORTED_VERSION")  # Legacy particle systems removed in Blender 4.x.
    engine.revision += 1
    return {"object": ob.name, "domain": domain, "configured": True}

def render_settings(engine, args):
    scene = engine.bpy.context.scene
    if args.get("action") == "get":
        return {"engine": scene.render.engine, "width": scene.render.resolution_x,
                "height": scene.render.resolution_y, "output_set": bool(scene.render.filepath)}
    if args.get("action") != "set":
        err("BAD_REQUEST")
    if "output" in args:
        scene.render.filepath = engine.path(args["output"], "write")
    if "engine" in args:
        if args["engine"] not in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES", "BLENDER_WORKBENCH"):
            err("BAD_REQUEST")
        scene.render.engine = args["engine"]
    scene.render.resolution_x = int(args.get("width", scene.render.resolution_x))
    scene.render.resolution_y = int(args.get("height", scene.render.resolution_y))
    if "samples" in args and scene.render.engine == "CYCLES":
        scene.cycles.samples = int(args["samples"])
    engine.revision += 1
    return {"engine": scene.render.engine, "width": scene.render.resolution_x, "height": scene.render.resolution_y}


def collection_edit(engine, args):
    b = engine.bpy
    act = args.get("action")
    if act == "list":
        return {"collections": [c.name for c in list(b.data.collections)[:200]]}
    name = args.get("collection")
    if not isinstance(name, str):
        err("BAD_REQUEST")
    if act == "create":
        coll = b.data.collections.new(name)
        b.context.scene.collection.children.link(coll)
    else:
        coll = b.data.collections.get(name)
        if coll is None:
            err("OP_NOT_FOUND")
    if act in ("link", "unlink", "move"):
        ob = b.data.objects.get(args.get("object"))
        if ob is None:
            err("OP_NOT_FOUND")
        if act in ("link", "move") and ob.name not in coll.objects:
            coll.objects.link(ob)
        if act == "unlink" and ob.name in coll.objects:
            coll.objects.unlink(ob)
        if act == "move":
            for source in list(ob.users_collection):
                if source != coll:
                    source.objects.unlink(ob)
    elif act in ("hide", "show"):
        coll.hide_viewport = act == "hide"
    elif act != "create":
        err("BAD_REQUEST")
    engine.revision += 1
    return {"collection": coll.name, "action": act}


FORMATS = {"fbx": ("fbx", "export_scene.fbx", "import_scene.fbx"),
           "obj": ("obj", "wm.obj_export", "wm.obj_import"),
           "gltf": ("glb", "export_scene.gltf", "import_scene.gltf"),
           "stl": ("stl", "wm.stl_export", "wm.stl_import"),
           "usd": ("usd", "wm.usd_export", "wm.usd_import"),
           "alembic": ("abc", "wm.alembic_export", "wm.alembic_import")}


def file_io(engine, name, args):
    fmt = args.get("format")
    if fmt not in FORMATS:
        err("BAD_REQUEST")
    ext, export_id, import_id = FORMATS[fmt]
    action = "read" if name == "file_import" else "write"
    filepath = engine.path(args.get("path"), action, ("." + ext,))
    if name == "file_export" and os.path.exists(filepath):
        err("CONSENT_REQUIRED")  # overwrite only after a specific per-call host approval
    if name == "file_import" and engine.bpy.context.preferences.filepaths.use_scripts_auto_execute:
        err("AUTORUN_ENABLED")
    # Not all Blender versions have these operators: return a stable error rather than guessing.
    target = import_id if name == "file_import" else export_id
    return operator(engine, target, {"filepath": filepath})


def context_set(engine, args):
    b = engine.bpy
    if "frame" in args:
        b.context.scene.frame_set(int(args["frame"]))
    if "selected" in args:
        for ob in b.context.selected_objects:
            ob.select_set(False)
        for name in args["selected"][:200]:
            ob = b.data.objects.get(name)
            if ob is None:
                err("OP_NOT_FOUND")
            ob.select_set(True)
    if "active" in args:
        ob = b.data.objects.get(args["active"])
        if ob is None:
            err("OP_NOT_FOUND")
        b.context.view_layer.objects.active = ob
    if "mode" in args:
        if args["mode"] not in ("OBJECT", "EDIT", "SCULPT", "POSE", "WEIGHT_PAINT", "VERTEX_PAINT"):
            err("BAD_REQUEST")
        operator(engine, "object.mode_set", {"mode": args["mode"]})
    engine.revision += 1
    return {"active": b.context.active_object.name if b.context.active_object else None, "mode": b.context.mode}


def view_set(engine, args):
    from .operations import require_keys
    require_keys(args, ("camera", "focus", "projection", "shading"))
    bpy = engine.bpy
    ctx = bpy.context
    if bpy.app.background or ctx.screen is None:
        err("NO_VIEW3D_AREA")
    area = next((item for item in ctx.screen.areas if item.type == "VIEW_3D"), None)
    if area is None:
        err("NO_VIEW3D_AREA")
    space = area.spaces.active
    shading = args.get("shading")
    projection = args.get("projection")
    if shading is not None and shading not in ("SOLID", "WIREFRAME", "MATERIAL", "RENDERED"):
        err("BAD_REQUEST")
    if projection is not None and projection not in ("PERSP", "ORTHO", "CAMERA"):
        err("BAD_REQUEST")
    camera = None
    if "camera" in args:
        camera = bpy.data.objects.get(args["camera"])
        if camera is None or camera.type != "CAMERA":
            err("OP_NOT_FOUND")
    focus = None
    if "focus" in args:
        focus = bpy.data.objects.get(args["focus"])
        if focus is None:
            err("OP_NOT_FOUND")
    # All inputs are resolved before changing viewport state.
    if shading is not None:
        space.shading.type = shading
    if projection is not None:
        space.region_3d.view_perspective = projection
    if camera is not None:
        ctx.scene.camera = camera
    if focus is not None:
        space.region_3d.view_location = focus.matrix_world.translation.copy()
    engine.revision += 1
    return {"shading": space.shading.type, "projection": space.region_3d.view_perspective,
            "camera": ctx.scene.camera.name if ctx.scene.camera else None,
            "focus": focus.name if focus else None}

def _checkpoint_digest(filepath):
    import hashlib
    hasher = hashlib.sha256()
    with open(filepath, "rb") as data:
        while True:
            part = data.read(1024 * 1024)
            if not part:
                break
            hasher.update(part)
    return hasher.hexdigest()


def checkpoint_create(engine, args):
    from .operations import require_keys
    require_keys(args, ("label",))
    label = args.get("label", "Tomny checkpoint")
    if not isinstance(label, str) or len(label) > 120:
        err("BAD_REQUEST")
    root = next((item["path"] for item in engine.roots if item["kind"] == "data"), None)
    if root is None:
        err("PATH_DENIED")
    folder = os.path.join(root, "checkpoints")
    os.makedirs(folder, exist_ok=True)
    identifier = uuid.uuid4().hex
    filepath = engine.path(os.path.join(folder, identifier + ".blend"), "write", (".blend",))
    if os.path.lexists(filepath):
        err("PATH_DENIED")
    # This path is generated by the addon under the approved root, not model input.
    # Save a COPY so the user's current .blend filename remains unchanged.
    try:
        result = engine.bpy.ops.wm.save_as_mainfile(
            "EXEC_DEFAULT", filepath=filepath, copy=True, compress=True,
            check_existing=False)
    except (RuntimeError, TypeError, ValueError):
        err("OP_ERROR")
    if "FINISHED" not in result or not os.path.isfile(filepath) or os.path.islink(filepath):
        err("OP_ERROR")
    length = os.path.getsize(filepath)
    if length <= 0 or length > 1024 * 1024 * 1024:
        err("SIZE_LIMIT")
    digest = _checkpoint_digest(filepath)
    engine.checkpoints[identifier] = {"path": filepath, "sha256": digest,
                                      "size": length, "revision": engine.revision}
    return {"checkpoint_id": identifier, "label": label, "size_bytes": length}


def checkpoint_restore(engine, args):
    from .operations import require_keys
    require_keys(args, ("checkpoint_id",), ("checkpoint_id",))
    identifier = args["checkpoint_id"]
    if not isinstance(identifier, str) or not re.fullmatch(r"[a-f0-9]{32}", identifier):
        err("BAD_REQUEST")
    record = engine.checkpoints.get(identifier)
    if record is None:
        err("OP_NOT_FOUND")
    filepath = engine.path(record["path"], "read", (".blend",))
    if os.path.islink(filepath) or not os.path.isfile(filepath):
        err("PATH_DENIED")
    if os.path.getsize(filepath) != record["size"] or \
            _checkpoint_digest(filepath) != record["sha256"]:
        err("CHECKPOINT_CHANGED")
    # A checkpoint from the current pairing session is the only permitted source.
    # Suppress embedded Python scripts and do not replace the user's UI layout.
    # The Main connector gate must require *per-call destructive consent*.
    try:
        result = engine.bpy.ops.wm.open_mainfile(
            "EXEC_DEFAULT", filepath=filepath, use_scripts=False,
            load_ui=False, display_file_selector=False)
    except (RuntimeError, TypeError, ValueError):
        err("OP_ERROR")
    if "FINISHED" not in result:
        err("OP_ERROR")
    engine.marks.clear()
    engine.revision += 1
    return {"checkpoint_id": identifier, "restored": True,
            "requires_scene_revalidation": True}


def undo_mark(engine, args):
    from .operations import require_keys
    require_keys(args, ("label",))
    snapshot = checkpoint_create(engine, {"label": args.get("label", "Tomny undo mark")})
    identifier = uuid.uuid4().hex
    engine.marks[identifier] = snapshot["checkpoint_id"]
    return {"mark_id": identifier, "revision": engine.revision}


def undo_to(engine, args):
    from .operations import require_keys
    require_keys(args, ("mark_id",), ("mark_id",))
    identifier = args["mark_id"]
    if not isinstance(identifier, str) or not re.fullmatch(r"[a-f0-9]{32}", identifier):
        err("BAD_REQUEST")
    checkpoint_id = engine.marks.get(identifier)
    if checkpoint_id is None:
        err("OP_NOT_FOUND")
    outcome = checkpoint_restore(engine, {"checkpoint_id": checkpoint_id})
    return {"mark_id": identifier, "restored": outcome["restored"],
            "requires_scene_revalidation": True}

def prop_set(engine, args):
    """All input is preflighted before the first write. Roll back if a Blender setter fails."""
    import math
    from .operations import ToolError
    if not isinstance(args, dict) or set(args) != {"sets"}:
        err("BAD_REQUEST")
    entries = args["sets"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= 100:
        err("BAD_REQUEST")
    updates = []
    seen = set()
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"path", "value"}:
            err("BAD_REQUEST")
        path = entry["path"]
        if not isinstance(path, str) or path in seen:
            err("BAD_REQUEST")
        seen.add(path)
        obj, field = engine._rna_object(path)
        base = {"location", "rotation_euler", "scale", "hide_render", "hide_viewport"}
        modifier_fields = {"width", "segments", "levels", "render_levels", "thickness", "offset",
                           "strength", "angle_limit", "show_viewport", "show_render",
                           "factor", "use_clamp_overlap", "use_axis"}
        allowed = base if '.modifiers["' not in path else modifier_fields
        if field not in allowed:
            err("POLICY_BLOCKED")
        descriptor = obj.bl_rna.properties.get(field)
        if descriptor is None or descriptor.is_readonly or descriptor.type in ("POINTER", "COLLECTION"):
            err("READ_ONLY_PROPERTY")
        value = entry["value"]
        if field in ("location", "rotation_euler", "scale"):
            if not isinstance(value, (tuple, list)) or len(value) != 3 or \
                    any(type(v) not in (int, float) or not math.isfinite(v) or abs(v) > 1000000 for v in value):
                err("BAD_REQUEST")
        elif descriptor.type == "BOOLEAN":
            if type(value) is not bool:
                err("BAD_REQUEST")
        elif descriptor.type in ("INT", "FLOAT"):
            if type(value) not in (float, int) or not math.isfinite(value):
                err("BAD_REQUEST")
            if descriptor.type == "INT" and type(value) is not int:
                err("BAD_REQUEST")
            if value < getattr(descriptor, "hard_min", -1000000) or \
                    value > getattr(descriptor, "hard_max", 1000000):
                err("OUT_OF_RANGE")
        else:
            err("POLICY_BLOCKED")
        old = getattr(obj, field)
        if field in ("location", "rotation_euler", "scale"):
            old = tuple(old)
        updates.append((obj, field, value, old))
    completed = []
    try:
        for obj, field, value, old in updates:
            setattr(obj, field, value)
            completed.append((obj, field, old))
    except (AttributeError, TypeError, ValueError, RuntimeError):
        rollback_ok = True
        for obj, field, old in reversed(completed):
            try:
                setattr(obj, field, old)
            except (AttributeError, TypeError, ValueError, RuntimeError):
                rollback_ok = False
        raise ToolError("OUT_OF_RANGE" if rollback_ok else "ROLLBACK_FAILED")
    engine.revision += 1
    return {"updated": len(completed)}

def execute(engine, name, args):
    # Every known name is handled. Unsupported variants fail explicitly and are never silently skipped.
    if name == "modifier": return modifier(engine, args)
    if name == "node_graph": return node_graph(engine, args)
    if name == "mesh_edit": return mesh_edit(engine, args)
    if name == "uv_edit": return uv_edit(engine, args)
    if name == "material_edit": return material_edit(engine, args)
    if name == "anim_edit": return anim_edit(engine, args)
    if name == "physics_bake": return physics_bake(engine, args)
    if name == "render_settings": return render_settings(engine, args)
    if name == "collection_edit": return collection_edit(engine, args)
    if name in ("file_export", "file_import"): return file_io(engine, name, args)
    if name == "context_set": return context_set(engine, args)
    if name == "view_set": return view_set(engine, args)
    if name == "undo_mark": return undo_mark(engine, args)
    if name == "undo_to": return undo_to(engine, args)
    if name == "checkpoint_create": return checkpoint_create(engine, args)
    if name == "checkpoint_restore": return checkpoint_restore(engine, args)
    if name == "render_preview": return capture.render_preview(engine, args)
    if name == "viewport_capture": return capture.viewport_capture(engine, args)
    if name == "prop_set": return prop_set(engine, args)
    if name == "batch":
        steps = args.get("steps")
        mode = args.get("on_error", "stop")
        if not isinstance(steps, list) or not (1 <= len(steps) <= 200) or mode not in ("stop", "continue"):
            err("BAD_REQUEST")
        # Every step must be preflighted before ANY step executes. Only bounded read-only
        # operations are safe without a second per-step approval from Main.
        read_only = frozenset(("ops_search", "op_describe", "rna_describe", "rna_get",
                              "data_query", "mesh_stats", "ui_state", "scene_summary"))
        for step in steps:
            if not isinstance(step, dict) or set(step) != {"name", "arguments"} or \
                    step.get("name") not in read_only or not isinstance(step.get("arguments"), dict):
                err("POLICY_BLOCKED")
        from .operations import ToolError
        results = []
        for step in steps:
            try:
                value = engine.execute(step["name"], step["arguments"])
                results.append({"name": step["name"], "result": value})
            except ToolError as problem:
                if mode == "stop":
                    raise
                results.append({"name": step["name"], "error": problem.code})
        return {"items": results}
    err("UNKNOWN_TOOL")
