"""Export the development scene-asset pack with Blender headless.

Usage:
  blender -b --python scripts/scene3d/export_dev_assets.py -- <output-dir>

Assets are host-owned primitives used for local development and E2E tests.
Release packs are built from authored .blend files, not from this script.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import sys

import bpy


def _output_dir() -> str:
    argv = sys.argv
    marker = argv.index("--") if "--" in argv else len(argv)
    args = argv[marker + 1 :]
    if args:
        return os.path.abspath(args[0])
    return os.path.abspath(os.path.join(".tmp", "scene-assets", "physics.basics"))


def _reset() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _material(name: str, color: tuple[float, float, float], roughness: float, metallic: float = 0.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    if shader is not None:
        shader.inputs["Base Color"].default_value = (*color, 1.0)
        shader.inputs["Roughness"].default_value = roughness
        shader.inputs["Metallic"].default_value = metallic
    return material


def _assign(obj, material) -> None:
    obj.data.materials.append(material)


def _triangles(obj) -> int:
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def _export(obj, filepath: str) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
    )


def _build_ground():
    bpy.ops.mesh.primitive_plane_add(size=12, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = "ground"
    _assign(obj, _material("ground", (0.34, 0.38, 0.44), 0.85))
    return obj


def _build_ball():
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.5, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = "ball"
    bpy.ops.object.shade_smooth()
    _assign(obj, _material("ball", (0.23, 0.51, 0.96), 0.35, 0.05))
    return obj


def _build_marker():
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.32, depth=0.06, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = "marker"
    _assign(obj, _material("marker", (0.95, 0.62, 0.18), 0.5))
    return obj


def _build_ramp():
    half_width = 2.0
    half_depth = 1.2
    height = 1.6
    vertices = [
        (-half_width, -half_depth, 0.0),
        (half_width, -half_depth, 0.0),
        (half_width, half_depth, 0.0),
        (-half_width, half_depth, 0.0),
        (-half_width, -half_depth, height),
        (-half_width, half_depth, height),
    ]
    faces = [
        (0, 1, 2, 3),
        (0, 4, 5, 3),
        (0, 1, 4),
        (1, 2, 5, 4),
        (2, 3, 5),
    ]
    mesh = bpy.data.meshes.new("ramp")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new("ramp", mesh)
    bpy.context.collection.objects.link(obj)
    _assign(obj, _material("ramp", (0.42, 0.66, 0.48), 0.7))
    return obj


def main() -> None:
    output = _output_dir()
    os.makedirs(output, exist_ok=True)
    _reset()

    assets = [
        ("env.ground", "env.ground.glb", _build_ground),
        ("physics.ball", "physics.ball.glb", _build_ball),
        ("util.marker", "util.marker.glb", _build_marker),
        ("physics.ramp", "physics.ramp.glb", _build_ramp),
    ]
    entries = []
    for asset_id, filename, builder in assets:
        for obj in list(bpy.data.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        obj = builder()
        filepath = os.path.join(output, filename)
        _export(obj, filepath)
        raw = open(filepath, "rb").read()
        entries.append(
            {
                "id": asset_id,
                "file": filename,
                "bytes": len(raw),
                "sha256": hashlib.sha256(raw).hexdigest(),
                "triangles": _triangles(obj),
            }
        )
        print(f"ASSET {asset_id} {filename} {len(raw)} {entries[-1]['sha256']}")

    manifest = {
        "schemaVersion": 1,
        "pack": "physics.basics",
        "version": "0.1.0-dev",
        "assets": entries,
    }
    with open(os.path.join(output, "manifest.json"), "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2, ensure_ascii=False)
    print("MANIFEST", os.path.join(output, "manifest.json"))


main()
