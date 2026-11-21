"""Safe, version-aware implementations of structured Blender tool variants.

This file belongs to the *optional* Tomny Blender Support package, never Core.
The Main connector gate is responsible for human approval before any action reaches here.
"""
import math
import re

_NODE_ID = re.compile(r"^(ShaderNode|GeometryNode|CompositorNode|Node)[A-Za-z0-9_]{1,72}$")
_OPAQUE_NAME = re.compile(r"^[A-Za-z0-9_ .-]{1,128}$")
_ALLOWED_ANIM_PATH = frozenset(("location", "rotation_euler", "rotation_quaternion", "scale", "hide_render"))
_ALLOWED_IMAGE_FORMATS = frozenset((".png", ".jpg", ".jpeg", ".webp", ".exr", ".tif", ".tiff"))


def refusal(code):
    from .operations import ToolError
    raise ToolError(code)


def _finite(value, bound=1000000):
    return type(value) in (int, float) and math.isfinite(value) and abs(value) <= bound


def _vec(value, count, bound=1000000):
    return isinstance(value, (tuple, list)) and len(value) == count and all(_finite(n, bound) for n in value)


def _limited_scalar(value):
    if type(value) in (bool, str):
        return isinstance(value, bool) or len(value) <= 128
    return _finite(value)


def _socket_value(value):
    return _limited_scalar(value) or _vec(value, 2) or _vec(value, 3) or _vec(value, 4)


def _node_type(domain, value):
    if not isinstance(value, str) or not _NODE_ID.fullmatch(value):
        refusal("POLICY_BLOCKED")
    if any(word in value.lower() for word in ("script", "osl", "fileoutput", "outputfile", "movie", "execute")):
        refusal("POLICY_BLOCKED")
    prefix = {"shader": ("ShaderNode", "Node"),
              "geometry": ("GeometryNode", "Node"),
              "world": ("ShaderNode", "Node"),
              "compositor": ("CompositorNode", "Node")}.get(domain)
    if prefix is None or not value.startswith(prefix):
        refusal("POLICY_BLOCKED")
    return value


def _socket(sockets, index):
    if type(index) is not int or index < 0 or index >= min(len(sockets), 128):
        refusal("UNKNOWN_SOCKET")
    return sockets[index]


def _id(value):
    if not isinstance(value, str) or not _OPAQUE_NAME.fullmatch(value):
        refusal("BAD_REQUEST")
    return value


def _node_spec_validate(domain, data):
    """Full preflight: no new node exists if an input is malformed."""
    if not isinstance(data, dict) or set(data) - {"nodes", "links"}:
        refusal("BAD_REQUEST")
    nodes, links = data.get("nodes"), data.get("links", [])
    if not isinstance(nodes, list) or not 1 <= len(nodes) <= 64 or not isinstance(links, list) or len(links) > 128:
        refusal("SIZE_LIMIT")
    identifiers = set()
    for item in nodes:
        if not isinstance(item, dict) or set(item) - {"id", "type", "location", "inputs", "props"}:
            refusal("BAD_REQUEST")
        identifier = _id(item.get("id"))
        if identifier in identifiers:
            refusal("BAD_REQUEST")
        identifiers.add(identifier)
        _node_type(domain, item.get("type"))
        if "location" in item and not _vec(item["location"], 2, 10000):
            refusal("BAD_REQUEST")
        inputs = item.get("inputs", {})
        props = item.get("props", {})
        if not isinstance(inputs, dict) or len(inputs) > 32 or not isinstance(props, dict) or len(props) > 16:
            refusal("SIZE_LIMIT")
        if any(not k.isdigit() or int(k) >= 128 or not _socket_value(v) for k, v in inputs.items()):
            refusal("BAD_REQUEST")
        # RNA settings are intentionally limited to non-executable node controls.
        if set(props) - {"label", "mute", "hide", "width"}:
            refusal("POLICY_BLOCKED")
        if any((k in ("label",) and (not isinstance(v, str) or len(v) > 96)) or
               (k in ("mute", "hide") and type(v) is not bool) or
               (k == "width" and not _finite(v, 1000)) for k, v in props.items()):
            refusal("BAD_REQUEST")
    for link in links:
        if not isinstance(link, (list, tuple)) or len(link) != 4:
            refusal("BAD_REQUEST")
        a, out, b, dest = link
        if a not in identifiers or b not in identifiers or type(out) is not int or type(dest) is not int or not (0 <= out < 128 and 0 <= dest < 128):
            refusal("BAD_REQUEST")
    return nodes, links


def node_graph_advanced(engine, domain, tree, act, spec):
    if not isinstance(spec, dict) or len(spec) > 256:
        refusal("BAD_REQUEST")
    if act == "layout":
        if set(spec) != {"positions"} or not isinstance(spec["positions"], dict) or len(spec["positions"]) > 128:
            refusal("BAD_REQUEST")
        changes = []
        for name, coords in spec["positions"].items():
            node = tree.nodes.get(_id(name))
            if node is None:
                refusal("OP_NOT_FOUND")
            if not _vec(coords, 2, 10000):
                refusal("BAD_REQUEST")
            changes.append((node, coords))
        for node, coords in changes:
            node.location = tuple(coords)
        engine.revision += 1
        return {"laid_out": len(changes)}
    if act != "apply_spec":
        refusal("BAD_REQUEST")
    nodes, links = _node_spec_validate(domain, spec)
    created = []
    names = {}
    try:
        for item in nodes:
            node = tree.nodes.new(_node_type(domain, item["type"]))
            created.append(node)
            node.name = item["id"]
            if "location" in item:
                node.location = tuple(item["location"])
            for key, val in item.get("props", {}).items():
                setattr(node, key, val)
            for index, val in item.get("inputs", {}).items():
                socket = _socket(node.inputs, int(index))
                if not hasattr(socket, "default_value"):
                    refusal("UNKNOWN_SOCKET")
                socket.default_value = val
            names[item["id"]] = node
        for a, out, b, dest in links:
            tree.links.new(_socket(names[a].outputs, out), _socket(names[b].inputs, dest))
    except Exception:
        for node in reversed(created):
            try:
                tree.nodes.remove(node)
            except Exception:
                pass
        raise
    engine.revision += 1
    return {"nodes_added": len(created), "links_added": len(links)}


def material_texture(engine, material, props):
    import os
    if not isinstance(props, dict) or set(props) - {"path", "socket"}:
        refusal("BAD_REQUEST")
    filepath = props.get("path")
    if not isinstance(filepath, str):
        refusal("BAD_REQUEST")
    filepath = engine.path(filepath, "read", _ALLOWED_IMAGE_FORMATS)
    if not os.path.isfile(filepath) or os.path.getsize(filepath) > 128 * 1024 * 1024:
        refusal("PATH_DENIED")
    socket_name = props.get("socket", "Base Color")
    if socket_name not in ("Base Color", "Roughness", "Metallic", "Normal"):
        refusal("POLICY_BLOCKED")
    if socket_name == "Normal":
        # Connecting color directly to a normal socket is incorrect. Require a typed normal-map graph.
        refusal("POLICY_BLOCKED")
    material.use_nodes = True
    tree = material.node_tree
    shader = next((node for node in tree.nodes if node.bl_idname == "ShaderNodeBsdfPrincipled"), None)
    if shader is None or tree is None:
        refusal("UNKNOWN_SOCKET")
    shader_input = shader.inputs.get(socket_name)
    if shader_input is None:
        refusal("UNKNOWN_SOCKET")
    image = engine.bpy.data.images.load(filepath, check_existing=True)
    node = tree.nodes.new("ShaderNodeTexImage")
    try:
        node.image = image
        node.label = "Tomny Image Texture"
        tree.links.new(node.outputs["Color"], shader_input)
    except Exception:
        tree.nodes.remove(node)
        raise
    engine.revision += 1
    return {"material": material.name, "image": image.name, "socket": socket_name}


def animate_action(engine, ob, spec):
    bpy = engine.bpy
    if not isinstance(spec, dict) or set(spec) - {"name", "assign"}:
        refusal("BAD_REQUEST")
    name = _id(spec.get("name"))
    action = bpy.data.actions.get(name)
    if action is None:
        action = bpy.data.actions.new(name)
    if spec.get("assign", True):
        if type(spec.get("assign", True)) is not bool:
            refusal("BAD_REQUEST")
        anim = ob.animation_data_create()
        try:
            anim.action = action
        except (AttributeError, RuntimeError, TypeError):
            refusal("UNSUPPORTED_VERSION")
    engine.revision += 1
    return {"action": action.name, "assigned": ob.animation_data is not None and ob.animation_data.action == action}


def animate_fcurve(engine, ob, path, frame, spec):
    if path not in _ALLOWED_ANIM_PATH:
        refusal("POLICY_BLOCKED")
    if not _finite(frame, 100000):
        refusal("BAD_REQUEST")
    if not isinstance(spec, dict) or set(spec) - {"index", "value", "interpolation"}:
        refusal("BAD_REQUEST")
    index = spec.get("index", 0)
    value = spec.get("value")
    if type(index) is not int or index < 0 or index > 3 or not _finite(value):
        refusal("BAD_REQUEST")
    interpolation = spec.get("interpolation", "BEZIER")
    if interpolation not in ("CONSTANT", "LINEAR", "BEZIER"):
        refusal("BAD_REQUEST")
    action = getattr(getattr(ob, "animation_data", None), "action", None)
    if action is None:
        refusal("OP_NOT_FOUND")
    # Blender 4.4+ layered Actions have a different channel API; do not mutate
    # with guessed paths. The caller can still use keyframe insertion.
    curves = getattr(action, "fcurves", None)
    if curves is None:
        refusal("UNSUPPORTED_VERSION")
    curve = curves.find(path, index=index) or curves.new(path, index=index)
    point = curve.keyframe_points.insert(frame, value, options={"FAST"})
    point.interpolation = interpolation
    curve.update()
    engine.revision += 1
    return {"action": action.name, "path": path, "index": index, "frame": frame}


def armature_create(engine, spec):
    bpy = engine.bpy
    if not isinstance(spec, dict) or set(spec) - {"name", "bones"}:
        refusal("BAD_REQUEST")
    name = _id(spec.get("name"))
    bones = spec.get("bones")
    if not isinstance(bones, list) or not (1 <= len(bones) <= 64):
        refusal("BAD_REQUEST")
    defined = {}
    for bone in bones:
        if not isinstance(bone, dict) or set(bone) - {"name", "head", "tail", "parent"}:
            refusal("BAD_REQUEST")
        key = _id(bone.get("name"))
        head, tail = bone.get("head"), bone.get("tail")
        if key in defined or not _vec(head, 3, 10000) or not _vec(tail, 3, 10000):
            refusal("BAD_REQUEST")
        if sum((a - b) ** 2 for a, b in zip(head, tail)) < 0.0001:
            refusal("BAD_REQUEST")
        defined[key] = bone
    for key, data in defined.items():
        parent = data.get("parent")
        if parent is not None and (parent not in defined or parent == key):
            refusal("BAD_REQUEST")
        seen = {key}
        while parent is not None:
            if parent in seen:
                refusal("BAD_REQUEST")
            seen.add(parent)
            parent = defined[parent].get("parent")
    if bpy.context.mode != "OBJECT":
        refusal("OP_POLL_FAILED")
    arm = bpy.data.armatures.new(name)
    obj = bpy.data.objects.new(name, arm)
    try:
        bpy.context.scene.collection.objects.link(obj)
        for selected in bpy.context.selected_objects:
            selected.select_set(False)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        engine.op_call({"operator": "object.mode_set", "props": {"mode": "EDIT"}})
        try:
            for key, data in defined.items():
                bone = arm.edit_bones.new(key)
                bone.head = tuple(data["head"])
                bone.tail = tuple(data["tail"])
            for key, data in defined.items():
                if data.get("parent"):
                    arm.edit_bones[key].parent = arm.edit_bones[data["parent"]]
        finally:
            engine.op_call({"operator": "object.mode_set", "props": {"mode": "OBJECT"}})
    except Exception:
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.armatures.remove(arm)
        raise
    engine.revision += 1
    return {"object": obj.name, "bones": len(bones)}
