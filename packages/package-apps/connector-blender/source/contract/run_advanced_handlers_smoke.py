"""Contract tests for typed advanced Blender tool implementations without bpy.

Tested with Python's built-in mocks rather than pretending this proves Blender
version compatibility. Run with python -B source/contract/run_advanced_handlers_smoke.py.
"""
import pathlib
import sys
import tempfile
from types import SimpleNamespace

SOURCE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / "addon"))
from tomni_bridge import advanced
from tomni_bridge.operations import Engine, ToolError


def rejected(fn, code):
    try:
        fn()
        raise AssertionError("expected refusal " + code)
    except ToolError as problem:
        assert problem.code == code, (problem.code, code)


class Socket:
    def __init__(self):
        self.default_value = 0.0


class Sockets(list):
    def get(self, _name):
        return self[0] if self else None

    def __getitem__(self, index):
        if isinstance(index, str):
            return self[0]
        return super().__getitem__(index)


class Node:
    def __init__(self, kind):
        self.bl_idname = kind
        self.name = kind
        self.location = (0, 0)
        self.inputs = Sockets(Socket() for _ in range(4))
        self.outputs = Sockets(Socket() for _ in range(4))


class Nodes(list):
    def new(self, kind):
        if kind == "ShaderNodeInvalid":
            raise ValueError("fake runtime missing node type")
        node = Node(kind)
        self.append(node)
        return node

    def get(self, name):
        return next((n for n in self if n.name == name), None)

    def remove(self, node):
        super().remove(node)


class Links(list):
    def new(self, _out, _input):
        self.append((_out, _input))


class Tree:
    def __init__(self):
        self.nodes = Nodes()
        self.links = Links()


class Actions(dict):
    def get(self, name, default=None):
        return super().get(name, default)

    def new(self, name):
        a = SimpleNamespace(name=name, fcurves=None)
        self[name] = a
        return a


class AnimObject:
    def __init__(self):
        self.animation_data = None

    def animation_data_create(self):
        self.animation_data = SimpleNamespace(action=None)
        return self.animation_data


class Property:
    identifier = "location"
    type = "FLOAT"
    subtype = "TRANSLATION"
    is_readonly = False
    hard_min = -1000
    hard_max = 1000


class Rna:
    identifier = "Object"
    properties = [Property()]


class FakeBpy:
    types = SimpleNamespace(Object=SimpleNamespace(bl_rna=Rna()))
    data = SimpleNamespace(actions=Actions())


def run():
    engine = SimpleNamespace(revision=0, bpy=FakeBpy())
    tree = Tree()
    good = {"nodes": [
        {"id": "Diffuse", "type": "ShaderNodeBsdfPrincipled", "location": [12, 8], "inputs": {"0": 0.5}},
        {"id": "Output", "type": "ShaderNodeOutputMaterial"}],
        "links": [["Diffuse", 0, "Output", 0]]}
    result = advanced.node_graph_advanced(engine, "shader", tree, "apply_spec", good)
    assert result == {"nodes_added": 2, "links_added": 1}
    assert len(tree.nodes) == 2 and len(tree.links) == 1
    result = advanced.node_graph_advanced(engine, "shader", tree, "layout",
                                          {"positions": {"Diffuse": [200, -200]}})
    assert result["laid_out"] == 1 and tree.nodes[0].location == (200, -200)
    old = len(tree.nodes)
    rejected(lambda: advanced.node_graph_advanced(engine, "shader", tree, "apply_spec",
              {"nodes": [{"id": "Evil", "type": "ShaderNodeScript"}]}), "POLICY_BLOCKED")
    rejected(lambda: advanced.node_graph_advanced(engine, "shader", tree, "apply_spec",
              {"nodes": [{"id": "Same", "type": "ShaderNodeValue"},
                         {"id": "Same", "type": "ShaderNodeValue"}]}), "BAD_REQUEST")
    try:
        advanced.node_graph_advanced(engine, "shader", tree, "apply_spec",
              {"nodes": [{"id": "Good", "type": "ShaderNodeValue"},
                         {"id": "Bad", "type": "ShaderNodeInvalid"}]})
        raise AssertionError("should fail due fake Blender runtime")
    except ValueError:
        pass
    assert len(tree.nodes) == old, "partial graph was not rolled back"

    obj = AnimObject()
    action = advanced.animate_action(engine, obj, {"name": "Walk", "assign": True})
    assert action == {"action": "Walk", "assigned": True}
    rejected(lambda: advanced.animate_fcurve(engine, obj, "drivers", 1, {"value": 3}), "POLICY_BLOCKED")
    rejected(lambda: advanced.animate_fcurve(engine, obj, "location", 1, {"value": 3}), "UNSUPPORTED_VERSION")
    rejected(lambda: advanced.material_texture(
        SimpleNamespace(path=lambda *_: (_ for _ in ()).throw(ToolError("PATH_DENIED"))),
        SimpleNamespace(name="Mat"), {"path": "/not-approved.png"}), "PATH_DENIED")

    policy = (SOURCE / "addon/tomni_bridge/ops-policy.json").read_bytes()
    bpy = SimpleNamespace(types=FakeBpy.types)
    observer = Engine(bpy, policy)
    result = observer.rna_describe({"type": "Object"})
    assert result["type"] == "Object" and result["properties"][0]["name"] == "location"
    rejected(lambda: observer.rna_describe({"type": "Text"}), "POLICY_BLOCKED")
    rejected(lambda: observer.rna_describe({}), "BAD_REQUEST")
    # Modifier RNA paths use only one named selector, not arbitrary eval.
    prop = SimpleNamespace(identifier="width", type="FLOAT", subtype="NONE",
                           is_readonly=False, hard_min=0, hard_max=10)
    modifier = SimpleNamespace(width=0.25, bl_rna=SimpleNamespace(properties={"width": prop}))
    bpy.data = SimpleNamespace(objects={"Cube": SimpleNamespace(modifiers={"Bevel": modifier})})
    reader = Engine(bpy, policy)
    resolved = reader.rna_get({"path": 'objects["Cube"].modifiers["Bevel"].width'})
    assert resolved["value"] == 0.25, resolved
    rejected(lambda: reader.rna_get({"path": 'objects["Cube"].__class__'}), "POLICY_BLOCKED")

    from tomni_bridge import actions
    changed = actions.prop_set(reader, {"sets": [{"path": 'objects["Cube"].modifiers["Bevel"].width',
                                                  "value": 0.5}]})
    assert changed["updated"] == 1 and modifier.width == 0.5
    rejected(lambda: actions.prop_set(reader, {"sets": [
        {"path": 'objects["Cube"].modifiers["Bevel"].width', "value": 0.75},
        {"path": 'objects["Cube"].__class__', "value": 1},
    ]}), "POLICY_BLOCKED")
    assert modifier.width == 0.5, "preflight mutated the first property"

    class FailingModifier:
        def __init__(self):
            object.__setattr__(self, "width", 0.5)
            object.__setattr__(self, "strength", 1.0)
            object.__setattr__(self, "bl_rna", SimpleNamespace(properties={
                "width": prop,
                "strength": SimpleNamespace(type="FLOAT", is_readonly=False, hard_min=0, hard_max=10)}))
        def __setattr__(self, field, value):
            if field == "strength":
                raise ValueError("simulated Blender RNA setter failure")
            object.__setattr__(self, field, value)
    failing = FailingModifier()
    bpy.data.objects["Cube"].modifiers["Broken"] = failing
    rejected(lambda: actions.prop_set(reader, {"sets": [
        {"path": 'objects["Cube"].modifiers["Broken"].width', "value": 0.9},
        {"path": 'objects["Cube"].modifiers["Broken"].strength', "value": 0.8},
    ]}), "OUT_OF_RANGE")
    assert failing.width == 0.5, "failed multi-set was not rolled back"

    # Configuring cloth is a bounded structured edit. Bake/free deliberately fail closed.
    class PhysicsModifiers(list):
        def new(self, name, kind):
            mod = SimpleNamespace(name=name, type=kind,
                settings=SimpleNamespace(bl_rna=SimpleNamespace(properties={})))
            self.append(mod)
            return mod
    physobj = SimpleNamespace(name="ClothMesh", type="MESH", rigid_body=None,
                              modifiers=PhysicsModifiers())
    bpy.data.objects["ClothMesh"] = physobj
    bpy.context = SimpleNamespace(mode="OBJECT")
    physics = SimpleNamespace(bpy=bpy, revision=0)
    configured = actions.physics_bake(physics, {"object": "ClothMesh", "action": "configure",
                                                "domain": "cloth", "props": {}})
    assert configured["configured"] and len(physobj.modifiers) == 1
    assert actions.physics_bake(physics, {"object": "ClothMesh",
        "action": "status", "domain": "cloth"})["configured"]
    rejected(lambda: actions.physics_bake(physics, {"object": "ClothMesh",
        "action": "bake", "domain": "cloth"}), "POLICY_BLOCKED")

    # Operators run only under a typed Blender area override and obey operator policy.
    class TestOp:
        def poll(self):
            return True
        def get_rna_type(self):
            return SimpleNamespace(properties=[SimpleNamespace(
                identifier="size", type="FLOAT", subtype="NONE")])
        def __call__(self, *_args, **props):
            assert props == {"size": 2}
            return {"FINISHED"}
    ctx = SimpleNamespace(mode="OBJECT", window=object(),
        screen=SimpleNamespace(areas=[SimpleNamespace(
            type="VIEW_3D", regions=[SimpleNamespace(type="WINDOW")])]),
        temp_override=lambda **kwargs: __import__("contextlib").nullcontext())
    bpy.context = ctx
    bpy.app = SimpleNamespace(background=False)
    bpy.ops = SimpleNamespace(mesh=SimpleNamespace(primitive_cube_add=TestOp()))
    bpy.data.objects["Cube"] = SimpleNamespace(name="Cube")
    operator = Engine(bpy, policy)
    result = operator.op_call({"operator": "mesh.primitive_cube_add", "props": {"size": 2},
                               "context": {"active": "Cube", "area": "VIEW_3D"}})
    assert result["status"] == ["FINISHED"], result
    rejected(lambda: operator.op_call({"operator": "mesh.primitive_cube_add",
        "context": {"area": "CONSOLE"}}), "POLICY_BLOCKED")
    rejected(lambda: operator.op_call({"operator": "mesh.primitive_cube_add",
        "context": {"mode": "EDIT"}}), "OP_POLL_FAILED")
    print("TOMNY_ADVANCED_HANDLERS_OK graph=create+layout+rollback animation=action+fcurve-gated rna=modifier+type op=context-checked")


if __name__ == "__main__":
    run()
