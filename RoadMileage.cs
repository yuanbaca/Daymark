using System;
using System.Collections.Generic;
using System.Drawing;

// The map contains street shapes, not turn restrictions or directions.
// Estimate the shortest connected street distance, without providing directions.
// Only public street topology is cached. No endpoint, snap or result is retained.
internal sealed partial class Roads
{
    const double EarthMiles=3958.7613, MaxConnector=.25;
    const int RoadShift=16, RoadCell=1<<RoadShift;
    const int ArcLimit=800000, VisitLimit=500000;
    sealed class LimitReached : Exception { }

    // Spherical chord distance in miles computed from Web Mercator positions.
    // It is a lower bound for A* and differs negligibly from arc length on
    // individual street segments. Use the same metric for connectors.
    static double Chord(Point a,Point b) {
        const double k=Math.PI/World;
        double x=Math.Sin((a.X-b.X)*k),y=Math.Sinh((a.Y-b.Y)*k);
        double scale=Math.Cosh(Math.PI-2*k*a.Y)*Math.Cosh(Math.PI-2*k*b.Y);
        return (2*EarthMiles)*Math.Sqrt((x*x+y*y)/scale);
    }
    static Point ProjectRoad(double lat,double lon) {
        return new Point((int)Math.Round(World*((lon+180)/360)),
            (int)Math.Round(World*(.5-Math.Log(Math.Tan(Math.PI/4+lat*Math.PI/360))/(2*Math.PI))));
    }

    // A tile stores outgoing directed arcs from its own vertices, including
    // arcs to other tiles. Only a shared vertex connects streets at a crossing.
    struct Arc { public Point To; public int Next; public float Miles; }
    sealed class RoadTile {
        public readonly Dictionary<Point,int> Head=new Dictionary<Point,int>();
        public readonly List<Arc> Arcs=new List<Arc>();
        public void Add(Point a,Point b,double miles) {
            if(Arcs.Count>=100000)throw new LimitReached();
            Head.TryGetValue(a,out int previous);
            Arcs.Add(new Arc {To=b,Miles=(float)miles,Next=previous});
            Head[a]=Arcs.Count;
        }
    }
    readonly Dictionary<int,RoadTile> roadTiles=new Dictionary<int,RoadTile>();
    readonly Queue<int> roadOrder=new Queue<int>();
    int totalArcs,roadVersion;
    static int CellOf(Point p) {return ((p.Y>>RoadShift)<<15)+(p.X>>RoadShift);}
    RoadTile Network(Point p,ref int budget) {
        int id=CellOf(p);
        if(roadTiles.TryGetValue(id,out var previous))return previous;
        int left=(p.X>>RoadShift)<<RoadShift,top=(p.Y>>RoadShift)<<RoadShift;
        var tile=new RoadTile();
        foreach(var grid in grids.Values) {
            // Each feature grid has cells at least as large as RoadCell.
            if(!grid.Cells.TryGetValue(((p.Y>>grid.Shift)<<15)+(p.X>>grid.Shift),out var list))continue;
            budget-=list.Count;
            if(budget<0)throw new LimitReached();
            foreach(var f in list) {
                if(f.Kind<Kind.Local || f.Kind>Kind.Freeway || f.Left>=left+RoadCell ||
                    f.Right<left || f.Top>=top+RoadCell || f.Bottom<top)continue;
                budget-=f.Points.Length;
                if(budget<0)throw new LimitReached();
                for(int i=1;i<f.Points.Length;i++) {
                    var a=f.Points[i-1];var b=f.Points[i];
                    bool here=CellOf(a)==id,there=CellOf(b)==id;
                    if((!here&&!there)||a==b||Math.Abs(a.X-b.X)>World/2)continue;
                    double miles=Chord(a,b);
                    if(here)tile.Add(a,b,miles);
                    if(there)tile.Add(b,a,miles);
                }
            }
        }
        while(totalArcs+tile.Arcs.Count>ArcLimit || roadTiles.Count>=2048) {
            int old=roadOrder.Dequeue();
            totalArcs-=roadTiles[old].Arcs.Count;roadTiles.Remove(old);
        }
        totalArcs+=tile.Arcs.Count;
        roadOrder.Enqueue(id);roadTiles.Add(id,tile);
        return tile;
    }

    struct Snap {
        public Point A,B,Foot;
        public double Lead;
    }
    // Nearest point on an ordinary street, never halfway down a freeway.
    // Ignore service roads (e.g. parking aisles and private driveways), paths,
    // ramps and limited-access highways for endpoint placement.
    bool TrySnap(Point p,ref int budget,out Snap result) {
        int radius=(int)Math.Ceiling(1.01*MaxConnector*World/(2*Math.PI*EarthMiles)*
            Math.Cosh(Math.PI-2*Math.PI*p.Y/World));
        int left=Math.Max(0,p.X-radius),top=Math.Max(0,p.Y-radius);
        int right=Math.Min(World,p.X+radius),bottom=Math.Min(World,p.Y+radius);
        double best=(double)radius*radius;
        result=new Snap();
        foreach(var grid in grids.Values) {
            for(int y=top>>grid.Shift;y<=bottom>>grid.Shift;y++)
            for(int x=left>>grid.Shift;x<=right>>grid.Shift;x++) {
                if(!grid.Cells.TryGetValue((y<<15)+x,out var list))continue;
                budget-=list.Count;
                if(budget<0)throw new LimitReached();
                foreach(var f in list) {
                    if(f.Kind<Kind.Local || f.Kind>Kind.Primary || f.Left>right ||
                        f.Right<left || f.Top>bottom || f.Bottom<top)continue;
                    budget-=f.Points.Length;
                    if(budget<0)throw new LimitReached();
                    for(int i=1;i<f.Points.Length;i++) {
                        Point a=f.Points[i-1],b=f.Points[i];
                        double dx=b.X-a.X,dy=b.Y-a.Y;
                        if(a==b || Math.Abs(dx)>World/2)continue;
                        double t=Math.Max(0,Math.Min(1,((p.X-a.X)*dx+(p.Y-a.Y)*dy)/(dx*dx+dy*dy)));
                        double xx=a.X+t*dx,yy=a.Y+t*dy;
                        double sq=(p.X-xx)*(p.X-xx)+(p.Y-yy)*(p.Y-yy);
                        if(sq>=best)continue;
                        best=sq;
                        result=new Snap {A=a,B=b,Foot=new Point((int)Math.Round(xx),(int)Math.Round(yy))};
                    }
                }
            }
        }
        result.Lead=Chord(p,result.Foot);
        return result.A!=result.B&&result.Lead<=MaxConnector;
    }

    struct Step { public Point At; public double G,F; }
    // Binary min-heap for the .NET Framework target. Outdated entries are
    // skipped when a shorter approach has already reached the same vertex.
    sealed class Frontier {
        readonly Point goal;
        readonly List<Step> heap=new List<Step>();
        readonly Dictionary<Point,double> distance=new Dictionary<Point,double>();
        public Frontier(Point end) {goal=end;}
        public void Offer(Point p,double g) {
            if(distance.TryGetValue(p,out double old)&&old<=g)return;
            if(distance.Count>=VisitLimit||heap.Count>=VisitLimit)throw new LimitReached();
            distance[p]=g;
            var step=new Step {At=p,G=g,F=g+Chord(p,goal)};
            int i=heap.Count;
            heap.Add(step);
            while(i>0) {
                int parent=(i-1)/2;
                if(heap[parent].F<=step.F)break;
                heap[i]=heap[parent];i=parent;
            }
            heap[i]=step;
        }
        public bool Pop(out Step step) {
            while(heap.Count!=0) {
                step=heap[0];
                int n=heap.Count-1;
                Step tail=heap[n];heap.RemoveAt(n);
                if(n>0) {
                    int i=0;
                    while(2*i+1<n) {
                        int child=2*i+1;
                        if(child+1<n&&heap[child+1].F<heap[child].F)child++;
                        if(heap[child].F>=tail.F)break;
                        heap[i]=heap[child];i=child;
                    }
                    heap[i]=tail;
                }
                if(distance[step.At]==step.G)return true;
            }
            step=default(Step);return false;
        }
    }

    // The calling map host checks its region's bounds before requesting a leg.
    // Null means the street distance could not be established within limits.
    public double? EstimateMiles(double fromLat,double fromLon,double toLat,double toLon) {
        if(!(Math.Abs(fromLat)<=85&&Math.Abs(fromLon)<=180&&Math.Abs(toLat)<=85&&Math.Abs(toLon)<=180))
            return null;
        Point start=ProjectRoad(fromLat,fromLon),end=ProjectRoad(toLat,toLon);
        // Both directions use the same search order on this undirected map.
        // A return trip should not reach the vertex limit just because the
        // outbound destination is in a much denser part of the network.
        if(start.X>end.X || (start.X==end.X&&start.Y>end.Y)) {
            Point swap=start;start=end;end=swap;
        }
        lock(roadTiles) {
            if(roadVersion!=sequence) {
                roadTiles.Clear();roadOrder.Clear();totalArcs=0;roadVersion=sequence;
            }
            try {
                int budget=24000000;
                if(!TrySnap(start,ref budget,out var a)||!TrySnap(end,ref budget,out var b))return null;
                if(start==end)return 0;
                double leads=a.Lead+b.Lead;
                if((a.A==b.A&&a.B==b.B)||(a.A==b.B&&a.B==b.A))
                    return leads+Chord(a.Foot,b.Foot);
                var queue=new Frontier(b.Foot);
                queue.Offer(a.A,Chord(a.Foot,a.A));
                queue.Offer(a.B,Chord(a.Foot,a.B));
                while(queue.Pop(out var step)) {
                    // For a goal segment endpoint, the remaining chord is the
                    // distance along that same segment to the snapped point.
                    if(step.At==b.A || step.At==b.B)return leads+step.F;
                    RoadTile tile=Network(step.At,ref budget);
                    tile.Head.TryGetValue(step.At,out int next);
                    while(next!=0) {
                        if(--budget<0)throw new LimitReached();
                        Arc edge=tile.Arcs[next-1];
                        queue.Offer(edge.To,step.G+edge.Miles);
                        next=edge.Next;
                    }
                }
            } catch(LimitReached) { return null; }
            return null;
        }
    }
}
