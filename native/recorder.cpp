#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <node_api.h>
#include "audio.h"
#include <cwchar>
#include <memory>
#include <new>

namespace {
constexpr ULONGLONG confirmMs = 10000;
constexpr ULONGLONG budgetMs = 45000;

// The bridge can be reached from another device. Its invocation can only arm
// a request. A fresh F8 press in the same foreground Windows client starts it.
HWND clientWindow() {
    const HWND h = GetForegroundWindow();
    if (!h || !IsWindowVisible(h) || IsIconic(h)) return nullptr;
    wchar_t cls[100]{};
    if (!GetClassNameW(h, cls, 100) || std::wcscmp(cls, L"FLUTTER_RUNNER_WIN32_WINDOW") != 0)
        return nullptr;
    DWORD pid{};
    GetWindowThreadProcessId(h, &pid);
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return nullptr;
    wchar_t name[2048]{};
    DWORD length = static_cast<DWORD>(std::size(name));
    const BOOL found = QueryFullProcessImageNameW(process, 0, name, &length);
    CloseHandle(process);
    const auto slash = found ? std::wcsrchr(name, L'\\') : nullptr;
    return slash && _wcsicmp(slash + 1, L"dsh_go.exe") == 0 ? h : nullptr;
}

struct Edge {
    bool down = false;
    bool pressed(bool current) {
        const bool start = current && !down;
        down = current;
        return start;
    }
};

// No keyboard hooks or background listener. Only F8 is sampled, only for an
// active request with the same foreground window. Never use the low bit.
bool f8Down() { return (GetAsyncKeyState(VK_F8) & 0x8000) != 0; }

struct Recorder {
    HWND window{};
    ULONGLONG opened{}, started{};
    Edge key;
    std::unique_ptr<voice::Microphone> mic;
    void clear() {
        mic.reset();
        window = nullptr;
        opened = started = 0;
    }
    bool foreground() const {
        return window && GetForegroundWindow() == window && IsWindowVisible(window) && !IsIconic(window);
    }
};

napi_value error(napi_env env, const char* code) {
    napi_throw_error(env, code, "Windows voice capture unavailable");
    return nullptr;
}

napi_value buffer(napi_env env, const voice::Samples& samples) {
    const auto bytes = voice::wave(samples);
    napi_value result{};
    if (bytes.empty() || napi_create_buffer_copy(env, bytes.size(), bytes.data(), nullptr, &result) != napi_ok)
        return error(env, "recorder");
    return result;
}

napi_value frame(napi_env env, const char* phase, ULONGLONG ms, int peak = 0) {
    napi_value obj{}, value{};
    if (napi_create_object(env, &obj) != napi_ok ||
        napi_create_string_utf8(env, phase, NAPI_AUTO_LENGTH, &value) != napi_ok ||
        napi_set_named_property(env, obj, "phase", value) != napi_ok ||
        napi_create_double(env, static_cast<double>(ms), &value) != napi_ok ||
        napi_set_named_property(env, obj, "ms", value) != napi_ok ||
        napi_create_int32(env, peak, &value) != napi_ok ||
        napi_set_named_property(env, obj, "peak", value) != napi_ok)
        return error(env, "recorder");
    return obj;
}

enum class Op { Arm, Poll, Finish, Cancel, Check };

template<Op op>
napi_value call(napi_env env, napi_callback_info info) {
    void* data{};
    if (napi_get_cb_info(env, info, nullptr, nullptr, nullptr, &data) != napi_ok || !data)
        return error(env, "recorder");
    auto& r = *static_cast<Recorder*>(data);
    auto fail = [&](const char* code) { r.clear(); return error(env, code); };
    try {
        if constexpr (op == Op::Check) {
            Edge edge{true};
            if (edge.pressed(true) || edge.pressed(false) || !edge.pressed(true) || edge.pressed(true))
                return error(env, "recorder");
            return buffer(env, voice::Samples(voice::rate / 2, 0));
        } else if constexpr (op == Op::Cancel) {
            r.clear();
            return nullptr;
        } else if constexpr (op == Op::Arm) {
            if (r.window) return error(env, "busy");
            r.window = clientWindow();
            if (!r.foreground()) return fail("focus");
            r.opened = GetTickCount64();
            r.key.down = f8Down();
            return nullptr;
        } else if constexpr (op == Op::Finish) {
            if (!r.foreground()) return fail("focus");
            if (!r.mic) return fail("recorder");
            auto mic = std::move(r.mic);
            r.clear();
            if (!mic->finish()) return error(env, mic->samples.size() < voice::rate / 5 ? "short" : "recorder");
            return buffer(env, mic->samples);
        } else {
            if (!r.foreground()) return fail("focus");
            const auto now = GetTickCount64();
            const bool pressed = r.key.pressed(f8Down());
            if (!r.mic) {
                if (now - r.opened >= confirmMs) return fail("approval");
                if (!pressed) return frame(env, "armed", confirmMs - (now - r.opened));
                if (clientWindow() != r.window) return fail("focus");
                r.mic = std::make_unique<voice::Microphone>();
                if (!r.mic->start()) return fail("recorder");
                r.started = now;
                return frame(env, "recording", 0);
            }
            if (!r.mic->poll()) return fail("recorder");
            const auto ms = now - r.started;
            const bool done = (pressed && ms >= 200) || now - r.opened >= budgetMs ||
                              ms >= voice::maxSeconds * 1000 || r.mic->samples.size() >= voice::maxSamples;
            return frame(env, done ? "finish" : "recording", ms, r.mic->peak);
        }
    } catch (...) {
        return fail("recorder");
    }
}
} // namespace

NAPI_MODULE_INIT() {
    auto* state = new(std::nothrow) Recorder;
    if (!state) return error(env, "recorder");
    if (napi_add_env_cleanup_hook(env, [](void* ptr) { delete static_cast<Recorder*>(ptr); }, state) != napi_ok) {
        delete state;
        return error(env, "recorder");
    }
    auto expose = [&](const char* name, napi_callback fn) {
        napi_value value{};
        return napi_create_function(env, name, NAPI_AUTO_LENGTH, fn, state, &value) == napi_ok &&
               napi_set_named_property(env, exports, name, value) == napi_ok;
    };
    if (!expose("arm", call<Op::Arm>) || !expose("poll", call<Op::Poll>) ||
        !expose("finish", call<Op::Finish>) || !expose("cancel", call<Op::Cancel>) ||
        !expose("selfTest", call<Op::Check>))
        return error(env, "recorder");
    return exports;
}
