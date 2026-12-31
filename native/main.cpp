#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "audio.h"
#include <cwchar>
#include <string>

#pragma comment(linker, "\"/manifestdependency:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'\"")

namespace {
constexpr UINT timerId = 1;
constexpr int primaryId = 101;
constexpr ULONGLONG approvalMs = 15000;
constexpr ULONGLONG captureBudgetMs = 46000;

class Dialog {
    HINSTANCE instance_;
    HWND window_{};
    HWND primary_{};
    HFONT heading_{}, body_{};
    const bool zh_;
    const bool test_;
    const int dpi_ = static_cast<int>(GetDpiForSystem());
    bool recording_ = false;
    ULONGLONG opened_ = 0, stopAt_ = 0;
    voice::Microphone mic_;

    int px(int n) const { return MulDiv(n, dpi_, 96); }
    const wchar_t* tr(const wchar_t* zh, const wchar_t* en) const { return zh_ ? zh : en; }
    HFONT font(int height, int weight) const {
        return CreateFontW(-px(height), 0, 0, 0, weight, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                           OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH,
                           tr(L"Microsoft YaHei UI", L"Segoe UI"));
    }
    HWND button(int id, int x, int width, const wchar_t* caption, bool main) {
        const HWND h = CreateWindowExW(0, L"BUTTON", caption, WS_CHILD | WS_VISIBLE | WS_TABSTOP |
                    (main ? BS_DEFPUSHBUTTON : BS_PUSHBUTTON), px(x), px(173), px(width), px(37), window_,
                    reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)), instance_, nullptr);
        SendMessageW(h, WM_SETFONT, reinterpret_cast<WPARAM>(body_), TRUE);
        return h;
    }
    void paint() {
        PAINTSTRUCT ps{};
        const HDC screen = BeginPaint(window_, &ps);
        const HDC dc = CreateCompatibleDC(screen);
        const HBITMAP image = CreateCompatibleBitmap(screen, px(456), px(160));
        auto original = SelectObject(dc, image);
        const RECT canvas{0, 0, px(456), px(160)};
        FillRect(dc, &canvas, GetSysColorBrush(COLOR_WINDOW));
        SetBkMode(dc, TRANSPARENT);
        const auto oldFont = SelectObject(dc, heading_);
        const COLORREF accent = recording_ ? RGB(199, 55, 59) : RGB(23, 107, 98);
        const auto oldPen = SelectObject(dc, GetStockObject(NULL_PEN));
        const auto oldBrush = SelectObject(dc, GetStockObject(DC_BRUSH));
        SetDCBrushColor(dc, accent);
        Ellipse(dc, px(25), px(31), px(37), px(43));
        SetTextColor(dc, GetSysColor(COLOR_WINDOWTEXT));
        auto label = [&](int x, int y, int right, const wchar_t* value, UINT flags) {
            RECT area{px(x), px(y), px(right), px(y + 49)};
            DrawTextW(dc, value, -1, &area, DT_NOPREFIX | flags);
        };
        label(47, 22, 330, recording_ ? tr(L"正在录音", L"Recording") :
              tr(L"准备语音输入", L"Ready to dictate"), DT_SINGLELINE);
        const auto now = GetTickCount64();
        const auto limit = recording_ ? stopAt_ : opened_ + approvalMs;
        const unsigned seconds = limit > now ? static_cast<unsigned>((limit - now + 999) / 1000) : 0;
        wchar_t clock[24]{};
        swprintf_s(clock, L"0:%02u", seconds);
        SetTextColor(dc, accent);
        label(336, 22, 432, clock, DT_RIGHT | DT_SINGLELINE);
        const int level = std::min(60, mic_.peak * 60 / 17000);
        for (int i = 0; i < 60; ++i) {
            const bool on = recording_ && i < level;
            SetDCBrushColor(dc, on ? accent : RGB(211, 220, 224));
            const int x = 24 + (i * 407) / 60;
            const int radius = on ? 10 : 5;
            RoundRect(dc, px(x), px(76 - radius), px(x + 4), px(76 + radius), px(3), px(3));
        }
        SelectObject(dc, body_);
        SetTextColor(dc, GetSysColor(COLOR_WINDOWTEXT));
        label(24, 103, 432, recording_
              ? tr(L"倒计时结束会自动转写。按 Esc 取消并丢弃本次录音。",
                   L"Transcription starts at zero. Press Esc to discard this recording.")
              : tr(L"点击开始后使用本机麦克风，最多录 40 秒。录音将发往配置的服务，文字只填入草稿。",
                   L"Start to record up to 40 seconds on this PC. Your ASR service will transcribe it into the draft."),
              DT_WORDBREAK);
        SelectObject(dc, oldBrush);
        SelectObject(dc, oldPen);
        SelectObject(dc, oldFont);
        BitBlt(screen, 0, 0, px(456), px(160), dc, 0, 0, SRCCOPY);
        SelectObject(dc, original);
        DeleteObject(image);
        DeleteDC(dc);
        EndPaint(window_, &ps);
    }

    void done(int code) {
        KillTimer(window_, timerId);
        mic_.close();
        ShowWindow(window_, SW_HIDE);
        DestroyWindow(window_);
        PostQuitMessage(code);
    }
    void submit() {
        if (!mic_.finish()) { done(3); return; }
        done(0);
    }
    void click() {
        if (test_) { done(2); return; }
        if (recording_) { submit(); return; }
        const auto now = GetTickCount64();
        if (now >= opened_ + approvalMs) { done(2); return; }
        if (!mic_.start()) { done(3); return; }
        recording_ = true;
        stopAt_ = std::min<ULONGLONG>(opened_ + captureBudgetMs, now + voice::maxSeconds * 1000);
        SetWindowTextW(primary_, tr(L"停止并转写", L"Stop and transcribe"));
        InvalidateRect(window_, nullptr, FALSE);
    }
    void tick() {
        const auto now = GetTickCount64();
        if (recording_) {
            if (!mic_.poll()) { done(3); return; }
            if (now >= stopAt_ || mic_.samples.size() >= voice::maxSamples) { submit(); return; }
        } else if (now >= opened_ + approvalMs) { done(2); return; }
        InvalidateRect(window_, nullptr, FALSE);
    }
    static LRESULT CALLBACK handle(HWND h, UINT msg, WPARAM wp, LPARAM lp) {
        auto* self = reinterpret_cast<Dialog*>(GetWindowLongPtrW(h, GWLP_USERDATA));
        if (msg == WM_NCCREATE) {
            self = static_cast<Dialog*>(reinterpret_cast<CREATESTRUCTW*>(lp)->lpCreateParams);
            self->window_ = h;
            SetWindowLongPtrW(h, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
        }
        if (self) {
            switch (msg) {
            case WM_COMMAND:
                if (LOWORD(wp) == IDCANCEL) self->done(2);
                else if (LOWORD(wp) == primaryId && HIWORD(wp) == BN_CLICKED) self->click();
                return 0;
            case WM_TIMER: self->tick(); return 0;
            case WM_CLOSE: self->done(2); return 0;
            case WM_PAINT: self->paint(); return 0;
            }
        }
        return DefWindowProcW(h, msg, wp, lp);
    }

public:
    Dialog(HINSTANCE instance, bool zh, bool test) : instance_(instance), zh_(zh), test_(test) {}
    ~Dialog() { DeleteObject(heading_); DeleteObject(body_); }
    int run() {
        WNDCLASSW wc{};
        wc.hInstance = instance_;
        wc.lpfnWndProc = handle;
        wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        wc.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
        wc.hbrBackground = GetSysColorBrush(COLOR_BTNFACE);
        wc.lpszClassName = L"DshGoVoiceCapture";
        if (!RegisterClassW(&wc)) return 3;
        heading_ = font(21, FW_SEMIBOLD);
        body_ = font(14, FW_NORMAL);
        const DWORD style = WS_CAPTION | WS_SYSMENU | WS_CLIPCHILDREN;
        RECT r{0, 0, px(456), px(230)};
        AdjustWindowRectEx(&r, style, FALSE, 0);
        const int w = r.right - r.left, h = r.bottom - r.top;
        RECT area{};
        SystemParametersInfoW(SPI_GETWORKAREA, 0, &area, 0);
        opened_ = GetTickCount64();
        if (!CreateWindowExW(0, wc.lpszClassName, tr(L"DSH Go  ·  语音输入", L"DSH Go  ·  Dictation"),
              style, (area.left + area.right - w) / 2, (area.top + area.bottom - h) / 2,
              w, h, nullptr, nullptr, instance_, this)) return 3;
        const HWND cancel = button(IDCANCEL, 135, 108, tr(L"取消", L"Cancel"), false);
        primary_ = button(primaryId, 255, 177, tr(L"开始录音", L"Start recording"), true);
        if (!cancel || !primary_ || !SetTimer(window_, timerId, 50, nullptr)) return 3;
        if (test_) {
            SendMessageW(window_, WM_PAINT, 0, 0);
            PostMessageW(window_, WM_CLOSE, 0, 0);
        } else {
            ShowWindow(window_, SW_SHOWNORMAL);
            // A remote action must never capture an Enter key intended for another app.
            SetFocus(cancel);
        }
        MSG m{};
        while (GetMessageW(&m, nullptr, 0, 0) > 0) {
            if (m.message == WM_KEYDOWN && m.wParam == VK_ESCAPE) { done(2); continue; }
            if (!IsDialogMessageW(window_, &m)) {
                TranslateMessage(&m);
                DispatchMessageW(&m);
            }
        }
        if (m.wParam == 0) return voice::emit(mic_.samples) ? 0 : 3;
        return static_cast<int>(m.wParam);
    }
};
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR command, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_SYSTEM_AWARE);
    const std::wstring arg(command);
    if (arg == L"--self-test") return voice::emit(voice::Samples(voice::rate / 2, 0)) ? 0 : 3;
    if (arg == L"--ui-test") return Dialog(instance, true, true).run() == 2 ? 0 : 3;
    if ((arg != L"--zh" && arg != L"--en") ||
        GetFileType(GetStdHandle(STD_OUTPUT_HANDLE)) != FILE_TYPE_PIPE) return 2;
    return Dialog(instance, arg == L"--zh", false).run();
}
