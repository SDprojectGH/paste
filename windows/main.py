import sys, math, ctypes
from PySide6.QtCore import Qt, QTimer, QPointF, QVariantAnimation, QEasingCurve, QRectF
from PySide6.QtGui import QPainter, QColor, QPainterPath, QPen, QCursor, QIcon, QRegion
from PySide6.QtWidgets import QApplication, QWidget

class Widget(QWidget):
    def __init__(self):
        super().__init__()
        self.setWindowFlags(Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint | Qt.Tool | Qt.WindowDoesNotAcceptFocus)
        self.setAttribute(Qt.WA_TranslucentBackground)
        self.setAttribute(Qt.WA_ShowWithoutActivating)
        self.progress = 0.0
        self.opened = False
        self.anim = QVariantAnimation(self)
        self.anim.setDuration(300)
        self.anim.setEasingCurve(QEasingCurve.OutCubic)
        self.anim.valueChanged.connect(self.animate)
        self.buttons = []
        self.hover = -1
        self.was_down = False
        self.place()
        self.update_mask()
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.poll)
        self.timer.start(35)
        QApplication.instance().screenAdded.connect(lambda _: self.place())
    def place(self):
        s = QApplication.primaryScreen().geometry()
        self.setGeometry(s.right()-259, s.center().y()-145, 260, 290)
    def animate(self, v):
        self.progress = float(v)
        self.update_mask()
        self.update()
    def update_mask(self):
        path = QPainterPath()
        path.moveTo(260,42)
        path.cubicTo(260,69,244,78,229,85)
        path.cubicTo(208,95,200,104,200,125)
        path.lineTo(200,165)
        path.cubicTo(200,186,208,195,229,205)
        path.cubicTo(244,212,260,221,260,248)
        path.closeSubpath()
        region = QRegion(path.toFillPolygon().toPolygon())
        if self.progress > .01:
            for c in self.centers():
                region |= QRegion(round(c.x()-24),round(c.y()-24),48,48,QRegion.Ellipse)
        self.setMask(region)
    def toggle(self, state=None):
        self.opened = not self.opened if state is None else state
        self.anim.stop()
        self.anim.setStartValue(self.progress)
        self.anim.setEndValue(1.0 if self.opened else 0.0)
        self.anim.start()
    def centers(self):
        p = self.progress
        return [QPointF(223-112*p, 145-55*p), QPointF(223-112*p,145+55*p)]
    def hit(self, pos):
        for i, c in enumerate(self.centers()):
            if self.progress > .55 and (pos-c).manhattanLength() < 30:
                return i
        if pos.x() >= 195 and abs(pos.y()-145) < 70:
            return 2
        return -1
    def poll(self):
        pos = self.mapFromGlobal(QCursor.pos())
        h = self.hit(pos)
        if h != self.hover:
            self.hover = h
            self.update()
        down = bool(ctypes.windll.user32.GetAsyncKeyState(1) & 0x8000)
        if down and not self.was_down and self.opened and not self.geometry().contains(QCursor.pos()):
            self.toggle(False)
        self.was_down = down
    def mousePressEvent(self, e):
        h = self.hit(e.position())
        if h == 2:
            self.toggle()
        elif h in (0,1):
            # Hide menu before sending Ctrl+C / Ctrl+V to the foreground app.
            self.toggle(False)
            QTimer.singleShot(100, lambda: self.shortcut(0x43 if h == 0 else 0x56))
    def shortcut(self, key):
        u = ctypes.windll.user32
        u.keybd_event(0x11, 0, 0, 0)
        u.keybd_event(key, 0, 0, 0)
        u.keybd_event(key, 0, 2, 0)
        u.keybd_event(0x11, 0, 2, 0)
    def icon(self, p, c, kind):
        p.save()
        p.translate(c)
        p.setPen(QPen(QColor('#ffffff'), 1.8, Qt.SolidLine, Qt.RoundCap, Qt.RoundJoin))
        p.setBrush(Qt.NoBrush)
        if kind == 'copy':
            p.drawRoundedRect(QRectF(-8,-9,12,14), 2, 2)
            p.drawRoundedRect(QRectF(-3,-4,12,14), 2, 2)
        else:
            p.drawRoundedRect(QRectF(-8,-8,16,19), 3, 3)
            p.setBrush(QColor('#20232b'))
            p.drawRoundedRect(QRectF(-4,-11,8,5), 2, 2)
        p.restore()
    def paintEvent(self, event):
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        # A smooth, tapered silhouette touching the right screen edge.
        path = QPainterPath()
        path.moveTo(260, 42)
        path.cubicTo(260, 69, 244, 78, 229, 85)
        path.cubicTo(208, 95, 200, 104, 200, 125)
        path.lineTo(200,165)
        path.cubicTo(200,186,208,195,229,205)
        path.cubicTo(244,212,260,221,260,248)
        path.closeSubpath()
        p.fillPath(path, QColor('#15171d'))
        self.icon(p, QPointF(231,145), 'paste')
        for i,c in enumerate(self.centers()):
            if self.progress <= .01: continue
            p.save()
            p.setOpacity(self.progress)
            p.setPen(Qt.NoPen)
            p.setBrush(QColor('#414652') if self.hover == i else QColor('#20232b'))
            p.drawEllipse(c, 24, 24)
            self.icon(p, c, 'copy' if i == 0 else 'paste')
            p.restore()

if __name__ == '__main__':
    app = QApplication(sys.argv)
    w = Widget()
    w.show()
    sys.exit(app.exec())
