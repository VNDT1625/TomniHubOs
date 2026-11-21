"""Blender-side structured tool engine. Python 3.10+, no arbitrary script evaluation.

Only the authenticated loopback bridge invokes this engine, on Blender's main thread.
Every bpy.ops call passes the vendored signed operator policy. Paths pass path_gate.
"""
import fnmatch
import json
import os
import re
import time
import uuid
from . import ops_policy, path_gate
from . import actions

OP_ID = re.compile(r"^[a-z][a-z0-9_]{0,63}\.[a-z][a-z0-9_]{0,63}$")
FIELD = re.compile(r"^[a-z_][a-z0-9_]{0,63}$")
MAX_ITEMS = 500
MAX_RESULT = 256 * 1024
READ_TOOLS = frozenset(("ops_search", "op_describe", "rna_describe", "rna_get",
    "data_query", "viewport_capture", "render_preview", "mesh_stats", "ui_state", "scene_summary"))
WRITE_TOOLS = frozenset(("op_call", "prop_set", "batch", "modifier", "node_graph", "mesh_edit",
    "uv_edit", "material_edit", "anim_edit", "physics_bake", "render_settings",
    "collection_edit", "file_export", "file_import", "context_set", "view_set",
    "undo_mark", "undo_to", "checkpoint_create", "checkpoint_restore"))
TOOL_NAMES = READ_TOOLS | WRITE_TOOLS


class ToolError(Exception):
    def __init__(self, code, description=""):
        super().__init__(description or code)
        self.code = code


def limited(value, depth=0):
    """Bounded, non-RNA JSON serialization. Never expose Text contents, python internals or files."""
    if depth >= 5:
        return "<depth>"
    if value is None or isinstance(value, (str, bool, int, float)):
        if isinstance(value, str):
            return value[:512]
        return value
    if isinstance(value, (tuple, list)):
        return [limited(x, depth + 1) for x in list(value)[:MAX_ITEMS]]
    if isinstance(value, dict):
        return {str(k)[:80]: limited(v, depth + 1) for k, v in list(value.items())[:100]}
    try:
        return [limited(x, depth + 1) for x in list(value)[:16]]
    except (TypeError, ValueError):
        return str(value)[:200]


def member(collection, name):
    if not isinstance(name, str) or not name or len(name) > 256:
        raise ToolError("BAD_REQUEST", "invalid object name")
    item = collection.get(name)
    if item is None:
        raise ToolError("OP_NOT_FOUND", "data block not present")
    return item


def require_keys(value, allowed, required=()):
    if not isinstance(value, dict) or len(value) > 256:
        raise ToolError("BAD_REQUEST")
    if any(key not in allowed for key in value) or any(key not in value for key in required):
        raise ToolError("BAD_REQUEST")


class Engine:
    def __init__(self, bpy, policy_bytes, roots=None):
        self.bpy = bpy
        parsed = ops_policy.load_ops_policy(policy_bytes) if hasattr(ops_policy, "load_ops_policy") else None
        if parsed is None:
            # Versions of the mirror exposing parse_ops_policy rather than a byte loader.
            try:
                parsed = ops_policy.parse_ops_policy(json.loads(policy_bytes.decode("utf-8")))
            except (ValueError, TypeError):
                parsed = {"ok": False}
        self.policy = parsed.get("policy") if parsed.get("ok") else None
        self.roots = []
        self.set_roots(roots or [])
        self.marks = {}
        self.checkpoints = {}
        self.revision = 0
        self.last_visual_revision = -1
        self.created_at = time.time()

    def set_roots(self, roots):
        if not isinstance(roots, list) or len(roots) > 16:
            raise ToolError("BAD_REQUEST")
        clean = []
        for root in roots:
            require_keys(root, ("kind", "path"), ("kind", "path"))
            if root["kind"] not in ("data", "workspace"):
                raise ToolError("BAD_REQUEST")
            p = root["path"]
            if not isinstance(p, str) or not os.path.isabs(p) or not os.path.isdir(p):
                raise ToolError("PATH_DENIED")
            real = os.path.realpath(p)
            if not os.path.isdir(real):
                raise ToolError("PATH_DENIED")
            clean.append({"kind": root["kind"], "path": real})
        self.roots = clean

    def path(self, value, action, filename_exts=None):
        if not self.roots:
            raise ToolError("PATH_DENIED", "no approved data roots")
        config = {"platform": "win32" if os.name == "nt" else "posix",
                  "roots": self.roots, "zones": [],
                  "resolver": path_gate.create_fs_resolver("win32" if os.name == "nt" else "posix")}
        verdict = path_gate.check_path(config, {"path": value, "action": action, "automation": False})
        if verdict.get("decision") != "allow":
            raise ToolError("PATH_DENIED", "path is not inside an approved root")
        resolved = verdict["path"]
        if filename_exts and os.path.splitext(resolved)[1].lower() not in filename_exts:
            raise ToolError("PATH_DENIED", "file extension not allowed")
        return resolved

    def check_op(self, op_id, props):
        if not isinstance(op_id, str) or OP_ID.fullmatch(op_id) is None:
            raise ToolError("BAD_REQUEST")
        op = self._get_op(op_id)
        if op is None:
            raise ToolError("OP_NOT_FOUND")
        try:
            rna = op.get_rna_type()
            parameters = {p.identifier: {"type": p.type, "subtype": p.subtype} for p in rna.properties
                          if p.identifier != "rna_type"}
        except Exception:
            raise ToolError("POLICY_UNCLASSIFIED")
        indexed = {"found": True, "props": parameters}
        decision = ops_policy.classify_operator(self.policy, op_id, props, indexed)
        if decision["policyClass"] == "blocked":
            raise ToolError(decision["code"] or "POLICY_BLOCKED")
        for param in decision.get("pathParams", []):
            value = props.get(param["name"])
            if not isinstance(value, str):
                raise ToolError("PATH_DENIED")
            self.path(value, param["action"])
        for implied in decision.get("implicitPaths", []):
            # Implicit output paths are risky even if props contain none; deny until explicitly validated.
            raise ToolError("PATH_DENIED", "implicit file output is blocked")
        if any(isinstance(v, str) and len(v) > 4096 for v in props.values()):
            raise ToolError("SIZE_LIMIT")
        return op, decision

    def _get_op(self, identifier):
        if OP_ID.fullmatch(identifier) is None:
            return None
        module, name = identifier.split(".")
        group = getattr(self.bpy.ops, module, None)
        return getattr(group, name, None) if group is not None else None

    def op_call(self, args):
        from contextlib import nullcontext
        require_keys(args, ("operator", "props", "context", "undo_label"), ("operator",))
        props = args.get("props", {})
        if not isinstance(props, dict) or len(props) > 256:
            raise ToolError("BAD_REQUEST")
        op, decision = self.check_op(args["operator"], props)
        override = args.get("context") or {}
        if not isinstance(override, dict) or set(override) - {"mode", "active", "selected", "area"}:
            raise ToolError("BAD_REQUEST")
        ctx = self.bpy.context
        if "mode" in override and override["mode"] != ctx.mode:
            raise ToolError("OP_POLL_FAILED", "use context_set to change modes")
        changes = {}
        if "active" in override:
            changes["active_object"] = member(self.bpy.data.objects, override["active"])
        if "selected" in override:
            names = override["selected"]
            if not isinstance(names, list) or len(names) > 100:
                raise ToolError("BAD_REQUEST")
            changes["selected_objects"] = [member(self.bpy.data.objects, name) for name in names]
        if "area" in override:
            permitted = {"VIEW_3D", "NODE_EDITOR", "IMAGE_EDITOR", "DOPESHEET_EDITOR",
                         "GRAPH_EDITOR", "PROPERTIES"}
            if override["area"] not in permitted:
                raise ToolError("POLICY_BLOCKED")
            if self.bpy.app.background or ctx.screen is None or ctx.window is None:
                raise ToolError("NO_VIEW3D_AREA")
            area = next((a for a in ctx.screen.areas if a.type == override["area"]), None)
            if area is None:
                raise ToolError("NO_VIEW3D_AREA")
            region = next((r for r in area.regions if r.type == "WINDOW"), None)
            if region is None:
                raise ToolError("NO_VIEW3D_AREA")
            changes.update({"window": ctx.window, "area": area, "region": region})
        cm = ctx.temp_override(**changes) if changes else nullcontext()
        try:
            with cm:
                if not op.poll():
                    raise ToolError("OP_POLL_FAILED")
                result = op("EXEC_DEFAULT", **props)
            if "RUNNING_MODAL" in result:
                raise ToolError("MODAL_NOT_SUPPORTED")
        except ToolError:
            raise
        except (TypeError, ValueError, RuntimeError, AttributeError):
            raise ToolError("OP_ERROR")
        self.revision += 1
        return {"operator": args["operator"], "status": sorted(result), "policyClass": decision["policyClass"]}

    def _describe(self, identifier):
        op = self._get_op(identifier)
        if op is None:
            return {"id": identifier, "available": False}
        try:
            rna = op.get_rna_type()
            arguments = []
            for p in list(rna.properties)[:128]:
                if p.identifier == "rna_type":
                    continue
                arguments.append({"name": p.identifier, "type": p.type, "subtype": p.subtype,
                                  "required": bool(getattr(p, "is_required", False))})
            classification = ops_policy.classify_operator(self.policy, identifier, {}, {"found": True})
            return {"id": identifier, "available": True, "description": str(rna.description)[:256],
                    "args": arguments, "policyClass": classification["policyClass"],
                    "poll": bool(op.poll())}
        except (AttributeError, RuntimeError):
            return {"id": identifier, "available": True, "error": "RNA_UNAVAILABLE"}

    def ops_search(self, args):
        require_keys(args, ("queries", "select", "limit", "max_bytes"))
        queries = args.get("queries", [])
        exact = args.get("select", [])
        if not queries and not exact:
            raise ToolError("BAD_REQUEST")
        if len(queries) > 6 or len(exact) > 16:
            raise ToolError("SIZE_LIMIT")
        found = []
        for item in exact:
            if isinstance(item, str) and OP_ID.fullmatch(item):
                found.append(item)
        for group in dir(self.bpy.ops):
            if group.startswith("_") or len(group) > 64:
                continue
            module = getattr(self.bpy.ops, group, None)
            if module is None:
                continue
            for name in dir(module):
                identifier = group + "." + name
                if name.startswith("_") or len(identifier) > 129:
                    continue
                if any(isinstance(term, str) and term.lower() in identifier.lower() for term in queries):
                    found.append(identifier)
                if len(found) > 2000:
                    break
            if len(found) > 2000:
                break
        results = []
        budget = int(args.get("max_bytes", 32768))
        for identifier in dict.fromkeys(found):
            row = self._describe(identifier)
            if row.get("policyClass") == "blocked":
                continue
            candidate = {"id": identifier, "policyClass": row.get("policyClass"),
                         "description": row.get("description", "")[:120]}
            if len(json.dumps(results + [candidate])) > budget:
                break
            results.append(candidate)
            if len(results) >= int(args.get("limit", 30)):
                break
        return {"items": results, "truncated": len(results) < len(set(found))}

    def op_describe(self, args):
        require_keys(args, ("ids",), ("ids",))
        ids = args["ids"]
        if not isinstance(ids, list) or len(ids) > 8:
            raise ToolError("BAD_REQUEST")
        return {"items": [self._describe(i) if isinstance(i, str) and OP_ID.fullmatch(i) else
                          {"available": False} for i in ids]}

    def _data_root(self, collection):
        allowed = {"objects", "meshes", "materials", "images", "collections", "node_groups",
                   "cameras", "lights", "actions"}
        if collection not in allowed:
            raise ToolError("BAD_REQUEST")
        return getattr(self.bpy.data, collection)

    def _rna_object(self, path):
        # A restricted grammar, not eval/path_resolve: exactly one data block, optional
        # modifier or constraint by name, and one simple RNA property. Text, drivers,
        # preferences and arbitrary Python attribute chains cannot be addressed.
        if not isinstance(path, str) or len(path) > 512:
            raise ToolError("BAD_REQUEST")
        pattern = (r'(objects|materials|collections|cameras|lights)\["([^"\\]{1,128})"\]'
                   r'(?:\.(modifiers|constraints)\["([^"\\]{1,128})"\])?'
                   r'(?:\.([a-z_][a-z0-9_]{0,63}))?')
        match = re.fullmatch(pattern, path)
        if match is None:
            raise ToolError("POLICY_BLOCKED")
        collection, name, subcollection, subname, field = match.groups()
        obj = member(self._data_root(collection), name)
        if subcollection:
            if collection != "objects" or getattr(obj, subcollection, None) is None:
                raise ToolError("POLICY_BLOCKED")
            obj = member(getattr(obj, subcollection), subname)
        return obj, field

    def rna_describe(self, args):
        require_keys(args, ("type", "path"))
        if ("type" in args) == ("path" in args):
            raise ToolError("BAD_REQUEST", "select one RNA type or data path")
        field = None
        if "path" in args:
            obj, field = self._rna_object(args["path"])
            rna = obj.bl_rna
        else:
            # A strict allowlist prevents inspection of Text, scripts, preferences,
            # add-ons, secrets and arbitrary Python classes via getattr.
            allowed = {"Object", "Mesh", "Material", "Collection", "Camera", "Light",
                       "Modifier", "Scene", "World", "Action", "Node",
                       "ShaderNodeBsdfPrincipled", "ShaderNodeTexImage", "Armature",
                       "Bone", "PoseBone", "Image", "MeshUVLoopLayer"}
            typename = args["type"]
            if not isinstance(typename, str) or typename not in allowed:
                raise ToolError("POLICY_BLOCKED")
            try:
                rna = getattr(self.bpy.types, typename).bl_rna
            except (AttributeError, RuntimeError):
                raise ToolError("UNKNOWN_PROPERTY")
        try:
            items = []
            for p in list(rna.properties)[:150]:
                label = p.identifier
                if any(token in label.lower() for token in ("script", "python", "file", "text", "path", "source", "library", "driver")):
                    continue
                item = {"name": label, "type": p.type, "subtype": p.subtype,
                        "readOnly": bool(p.is_readonly)}
                if p.type == "ENUM":
                    item["values"] = [e.identifier for e in list(p.enum_items)[:32]]
                if p.type in ("FLOAT", "INT"):
                    lo, hi = getattr(p, "hard_min", None), getattr(p, "hard_max", None)
                    if isinstance(lo, (int, float)) and isinstance(hi, (int, float)):
                        item["min"], item["max"] = lo, hi
                items.append(item)
                if len(items) >= 100:
                    break
            return {"type": rna.identifier, "field": field, "properties": items}
        except (AttributeError, RuntimeError, TypeError):
            raise ToolError("UNKNOWN_PROPERTY")

    def rna_get(self, args):
        require_keys(args, ("path", "depth", "fields"), ("path",))
        obj, field = self._rna_object(args["path"])
        if field:
            return {"path": args["path"], "value": self._read_field(obj, field)}
        fields = args.get("fields") or ("name", "type", "location", "rotation_euler", "scale")
        return {"path": args["path"], "values": {name: self._read_field(obj, name) for name in fields[:50]}}

    def _read_field(self, obj, field):
        forbidden = ("text", "script", "python", "driver", "file", "path", "source", "library")
        if not FIELD.fullmatch(field) or field.startswith("_") or "__" in field or any(key in field for key in forbidden):
            raise ToolError("POLICY_BLOCKED")
        item = obj.bl_rna.properties.get(field)
        if item is None:
            raise ToolError("UNKNOWN_PROPERTY")
        value = getattr(obj, field)
        if getattr(item, "type", "") in ("POINTER", "COLLECTION"):
            return "<reference>"
        return limited(value)

    def data_query(self, args):
        require_keys(args, ("collection", "filter", "fields", "limit", "offset"), ("collection",))
        data = self._data_root(args["collection"])
        selection = args.get("filter") or {}
        require_keys(selection, ("name_glob", "type"))
        name_glob = selection.get("name_glob", "*")
        category = selection.get("type")
        if not isinstance(name_glob, str) or len(name_glob) > 128:
            raise ToolError("BAD_REQUEST")
        if category is not None and (not isinstance(category, str) or len(category) > 64):
            raise ToolError("BAD_REQUEST")
        page, offset = args.get("limit", 50), args.get("offset", 0)
        if type(page) is not int or not 1 <= page <= 200 or type(offset) is not int or not 0 <= offset <= 1000000:
            raise ToolError("BAD_REQUEST")
        fields = args.get("fields", ["name"])
        if not isinstance(fields, list) or len(fields) > 30 or any(not isinstance(x, str) for x in fields):
            raise ToolError("BAD_REQUEST")
        rows = []
        for value in data:
            if not fnmatch.fnmatchcase(value.name, name_glob):
                continue
            if category is not None and getattr(value, "type", None) != category:
                continue
            if offset:
                offset -= 1
                continue
            row = {"name": value.name[:256]}
            for field in fields:
                if field == "name":
                    continue
                try:
                    row[field] = self._read_field(value, field)
                except ToolError:
                    pass
            rows.append(row)
            if len(rows) >= page:
                break
        return {"items": rows, "truncated": len(rows) >= page}

    def ui_state(self, args):
        require_keys(args, ())
        ctx = self.bpy.context
        screen = getattr(ctx, "screen", None)
        areas = []
        if screen is not None:
            for area in list(screen.areas)[:16]:
                areas.append({"type": area.type,
                              "has_window_region": any(region.type == "WINDOW" for region in area.regions)})
        workspace = getattr(ctx, "workspace", None)
        units = getattr(ctx.scene, "unit_settings", None)
        return {"blender": list(self.bpy.app.version), "has_ui": not self.bpy.app.background,
                "mode": ctx.mode, "active": ctx.active_object.name if ctx.active_object else None,
                "selected": [o.name[:256] for o in ctx.selected_objects[:100]],
                "frame": ctx.scene.frame_current, "workspace": workspace.name if workspace else None,
                "areas": areas, "is_dirty": bool(getattr(self.bpy.data, "is_dirty", False)),
                "units": getattr(units, "system", "NONE")}

    def scene_summary(self, args):
        require_keys(args, ("max_objects",))
        cap = args.get("max_objects", 100)
        if type(cap) is not int or not 1 <= cap <= 500:
            raise ToolError("BAD_REQUEST")
        scene = self.bpy.context.scene
        items = []
        for ob in scene.objects:
            if len(items) >= cap:
                break
            slots = getattr(ob, "material_slots", [])
            mats = [slot.material.name for slot in list(slots)[:12] if slot.material is not None]
            items.append({"name": ob.name[:256], "type": ob.type,
                          "location": limited(tuple(ob.location)), "materials": mats,
                          "hidden": bool(getattr(ob, "hide_viewport", False))})
        collections = []
        root = getattr(scene, "collection", None)
        pending = [(root, 0)] if root is not None else []
        while pending and len(collections) < 100:
            item, depth = pending.pop(0)
            collections.append({"name": item.name[:256], "depth": depth,
                                "objects": len(item.objects)})
            if depth < 6:
                pending.extend((child, depth + 1) for child in list(item.children)[:100])
        return {"scene": scene.name[:256], "objects": items, "collections": collections,
                "truncated": len(scene.objects) > cap or bool(pending)}

    def mesh_stats(self, args):
        require_keys(args, ("objects", "max_triangles"))
        objects = args.get("objects")
        if objects is None:
            objects = [ob.name for ob in self.bpy.context.scene.objects if ob.type == "MESH"][:30]
        if not isinstance(objects, list) or len(objects) > 30 or any(not isinstance(x, str) for x in objects):
            raise ToolError("BAD_REQUEST")
        cap = args.get("max_triangles", 500000)
        if type(cap) is not int or not 100 <= cap <= 500000:
            raise ToolError("BAD_REQUEST")
        results = []
        for name in objects:
            ob = member(self.bpy.data.objects, name)
            if ob.type != "MESH":
                continue
            mesh = ob.data
            triangles = 0
            tris, quads, ngons, zero_area = 0, 0, 0, 0
            sampled = 0
            for poly in mesh.polygons:
                if sampled >= min(cap, 100000):
                    break
                sides = len(poly.vertices)
                tris += sides == 3
                quads += sides == 4
                ngons += sides > 4
                triangles += max(0, sides - 2)
                if getattr(poly, "area", 1) <= 1.0e-12:
                    zero_area += 1
                sampled += 1
            materials = getattr(mesh, "materials", [])
            uv = getattr(mesh, "uv_layers", [])
            results.append({"object": ob.name[:256], "vertices": len(mesh.vertices),
                            "edges": len(mesh.edges), "faces": len(mesh.polygons),
                            "estimated_triangles": triangles,
                            "triangles": tris, "quads": quads, "ngons": ngons,
                            "zero_area_faces": zero_area, "sampled_faces": sampled,
                            "stats_truncated": sampled < len(mesh.polygons),
                            "uv_layers": [item.name[:128] for item in list(uv)[:20]],
                            "material_slots": len(materials),
                            "empty_material_slots": sum(mat is None for mat in materials),
                            "modifiers": len(ob.modifiers), "dimensions": limited(tuple(ob.dimensions)),
                            "unapplied_scale": any(abs(x - 1) > 0.0001 for x in ob.scale)})
        return {"items": results}

    def execute(self, name, args):
        if name not in TOOL_NAMES or not isinstance(args, dict):
            raise ToolError("UNKNOWN_TOOL")
        read = {
            "ops_search": self.ops_search, "op_describe": self.op_describe,
            "rna_describe": self.rna_describe, "rna_get": self.rna_get,
            "data_query": self.data_query, "ui_state": self.ui_state,
            "scene_summary": self.scene_summary, "mesh_stats": self.mesh_stats,
        }
        if name in read:
            result = read[name](args)
        elif name == "op_call":
            result = self.op_call(args)
        else:
            result = actions.execute(self, name, args)
        if name in ("viewport_capture", "render_preview"):
            self.last_visual_revision = self.revision
        try:
            if len(json.dumps(result, ensure_ascii=False)) > MAX_RESULT:
                raise ToolError("SIZE_LIMIT")
        except (TypeError, ValueError):
            raise ToolError("INTERNAL")
        return result
