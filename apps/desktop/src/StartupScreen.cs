using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

sealed class StartupScreen : Control {
    readonly Timer animation = new Timer { Interval = 40 };
    readonly Stopwatch elapsed = Stopwatch.StartNew();
    readonly Bitmap mark;
    readonly Font heading = new Font("Segoe UI Semibold", 22, FontStyle.Regular);
    readonly Font detail = new Font("Segoe UI", 11, FontStyle.Regular);
    Rectangle track;
    bool failed;

    public StartupScreen() {
        DoubleBuffered = true;
        ResizeRedraw = true;
        Dock = DockStyle.Fill;
        BackColor = Color.FromArgb(15, 15, 17);
        ForeColor = Color.FromArgb(244, 244, 245);
        AccessibleRole = AccessibleRole.StatusBar;
        using (var stream = typeof(StartupScreen).Assembly.GetManifestResourceStream("StartupMark"))
        using (var image = Image.FromStream(stream)) mark = new Bitmap(image);
        animation.Tick += delegate { Invalidate(track); };
        VisibleChanged += delegate { animation.Enabled = Visible && !failed; };
        UpdateStage("Starting local services\u2026");
    }

    public void UpdateStage(string detailText, bool failure = false) {
        failed = failure;
        Text = detailText;
        AccessibleName = "HR Automation. " + detailText;
        animation.Enabled = Visible && !failed;
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e) {
        var canvas = e.Graphics;
        float scale = canvas.DpiX / 96f;
        int center = Width / 2;
        int middle = Height / 2;
        int size = (int)(80 * scale);
        track = new Rectangle(center - (int)(118 * scale), middle + (int)(95 * scale),
            (int)(236 * scale), Math.Max(3, (int)(3 * scale)));
        if (!track.Contains(e.ClipRectangle)) {
            canvas.InterpolationMode = InterpolationMode.HighQualityBicubic;
            canvas.DrawImage(mark, center - size / 2, middle - (int)(111 * scale), size, size);
            DrawLine(canvas, "HR Automation", heading, ForeColor, middle - (int)(14 * scale));
            DrawLine(canvas, Text, detail, Color.FromArgb(169, 171, 181), middle + (int)(40 * scale));
        }
        using (var rail = new SolidBrush(Color.FromArgb(53, 53, 60))) canvas.FillRectangle(rail, track);
        var stripe = track;
        if (!failed) {
            stripe.Width = track.Width / 3;
            double phase = 0.5 - 0.5 * Math.Cos(elapsed.Elapsed.TotalSeconds * Math.PI * 1.35);
            stripe.X += (int)((track.Width - stripe.Width) * phase);
        }
        using (var brush = new SolidBrush(failed ? Color.Salmon : Color.FromArgb(94, 234, 212)))
            canvas.FillRectangle(brush, stripe);
    }

    void DrawLine(Graphics g, string text, Font font, Color color, int top) {
        var rect = new Rectangle(0, top, Width, font.Height + 8);
        TextRenderer.DrawText(g, text, font, rect, color,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
    }

    protected override void Dispose(bool disposing) {
        if (disposing) {
            animation.Dispose();
            heading.Dispose();
            detail.Dispose();
            mark.Dispose();
        }
        base.Dispose(disposing);
    }
}
