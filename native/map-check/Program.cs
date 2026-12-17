using System.Numerics;
using System.Text.Json;
using SteamDatabase.ValvePak;
using ValveResourceFormat;
using ValveResourceFormat.ResourceTypes;

// Read the local map's static collision mesh. No game assets leave this process.
using var pkg = new Package();
pkg.Read(args[0]);
var map = Path.GetFileNameWithoutExtension(args[0]);
var entry = pkg.FindEntry($"maps/{map}/world_physics.vmdl_c") ?? throw new InvalidDataException("Missing map physics");
pkg.ReadEntry(entry, out var bytes);
using var resource = new Resource();
resource.Read(new MemoryStream(bytes));
var phys = ((Model)resource.DataBlock!).GetEmbeddedPhys()!;
var triangles = new List<Triangle>();
var poses = phys.BindPose;
for (var i = 0; i < phys.Parts.Length; ++i)
{
    var shape = phys.Parts[i].Shape;
    var transform = poses.Length == 0 ? Matrix4x4.Identity : poses[i];
    Vector3 V(Vector3 x) => Vector3.Transform(x, transform);
    foreach (var obj in shape.Meshes)
    {
        var v = obj.Shape.GetVertices();
        foreach (var t in obj.Shape.GetTriangles())
            triangles.Add(new(V(v[t.X]), V(v[t.Y]), V(v[t.Z])));
    }
    foreach (var obj in shape.Hulls)
    {
        var h = obj.Shape;
        var v = h.GetVertexPositions();
        var edges = h.GetEdges();
        foreach (var face in h.GetFaces())
        {
            var first = edges[face.Edge];
            var current = edges[first.Next];
            for (int k = 0; k < edges.Length && current.Next != face.Edge; ++k)
            {
                var next = edges[current.Next];
                triangles.Add(new(V(v[first.Origin]), V(v[current.Origin]), V(v[next.Origin])));
                current = next;
            }
        }
    }
}
if (triangles.Count == 0) throw new InvalidDataException("Empty map");
var tree = new Tree(triangles.ToArray());
var segments = JsonSerializer.Deserialize<float[][]>(Console.ReadLine()!)!;
var hits = segments.Select(r => tree.Hit(new(r[0], r[1], r[2]), new(r[3], r[4], r[5]))).ToArray();
Console.WriteLine(JsonSerializer.Serialize(new { count = triangles.Count, hits }));

readonly record struct Triangle(Vector3 A, Vector3 B, Vector3 C)
{
    public bool Hit(Vector3 start, Vector3 end)
    {
        var d = end - start;
        var ab = B - A;
        var ac = C - A;
        var p = Vector3.Cross(d, ac);
        var det = Vector3.Dot(ab, p);
        if (Math.Abs(det) < 1e-6f) return false;
        var t = start - A;
        var u = Vector3.Dot(t, p) / det;
        if (u < 0 || u > 1) return false;
        var q = Vector3.Cross(t, ab);
        var v = Vector3.Dot(d, q) / det;
        if (v < 0 || u + v > 1) return false;
        var f = Vector3.Dot(ac, q) / det;
        return f > 0 && f < 1;
    }
}
sealed class Tree
{
    Vector3 lo = new(float.PositiveInfinity), hi = new(float.NegativeInfinity);
    Tree? left, right;
    Triangle[]? leaf;
    public Tree(Triangle[] list)
    {
        foreach (var tri in list)
        {
            lo = Vector3.Min(lo, Vector3.Min(tri.A, Vector3.Min(tri.B, tri.C)));
            hi = Vector3.Max(hi, Vector3.Max(tri.A, Vector3.Max(tri.B, tri.C)));
        }
        if (list.Length <= 16) { leaf = list; return; }
        var s = hi - lo;
        var k = s.X >= s.Y && s.X >= s.Z ? 0 : s.Y > s.Z ? 1 : 2;
        Array.Sort(list, (a,b) => a.A[k].CompareTo(b.A[k]));
        left = new Tree(list[..(list.Length/2)]);
        right = new Tree(list[(list.Length/2)..]);
    }
    public bool Hit(Vector3 a, Vector3 b)
    {
        var from = 0f;
        var to = 1f;
        for (int k=0;k<3;k++)
        {
            var d = b[k] - a[k];
            if (Math.Abs(d)<1e-6f) { if (a[k]<lo[k] || a[k]>hi[k]) return false; continue; }
            var l = (lo[k]-a[k])/d;
            var h = (hi[k]-a[k])/d;
            from = Math.Max(from, Math.Min(l,h));
            to = Math.Min(to, Math.Max(l,h));
            if (from>to) return false;
        }
        if(leaf != null) { foreach(var tri in leaf) if(tri.Hit(a,b)) return true; return false; }
        return left!.Hit(a,b) || right!.Hit(a,b);
    }
}
