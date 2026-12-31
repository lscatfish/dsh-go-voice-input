#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <winsock2.h>
#include <iphlpapi.h>
#include <node_api.h>
#include "audio.h"
#include <cwchar>
#include <memory>
#include <new>

namespace {
// A remote bridge must never be able to open the Windows microphone.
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

// The local Flutter client uses two loopback connections to the same Host:
// one for the tap, one for the native dock stream. Check both against the
// foreground process. No network details or input events leave this function.
bool ownsClick(DWORD host, DWORD tap, DWORD stream) {
    if (!host || !tap || !stream || host > 65535 || tap > 65535 || stream > 65535 || tap == stream)
        return false;
    const HWND window = clientWindow();
    if (!window) return false;
    LASTINPUTINFO input{sizeof(LASTINPUTINFO), 0};
    if (!GetLastInputInfo(&input) || GetTickCount() - input.dwTime > 3000) return false;
    DWORD pid{};
    if (!GetWindowThreadProcessId(window, &pid) || !pid) return false;

    ULONG bytes = 0;
    if (GetTcpTable2(nullptr, &bytes, FALSE) != ERROR_INSUFFICIENT_BUFFER) return false;
    std::vector<BYTE> storage;
    for (int attempt = 0; attempt < 3; ++attempt) {
        storage.resize(bytes);
        const auto table = reinterpret_cast<PMIB_TCPTABLE2>(storage.data());
        const auto rc = GetTcpTable2(table, &bytes, FALSE);
        if (rc == ERROR_INSUFFICIENT_BUFFER) continue;
        if (rc != NO_ERROR) return false;
        bool hasTap = false, hasStream = false;
        for (DWORD i = 0; i < table->dwNumEntries; ++i) {
            const auto& row = table->table[i];
            if (row.dwOwningPid != pid || row.dwState != MIB_TCP_STATE_ESTAB ||
                row.dwLocalAddr != htonl(INADDR_LOOPBACK) || row.dwRemoteAddr != htonl(INADDR_LOOPBACK) ||
                ntohs(static_cast<u_short>(row.dwRemotePort)) != host) continue;
            const auto client = ntohs(static_cast<u_short>(row.dwLocalPort));
            if (client == tap) hasTap = true;
            if (client == stream) hasStream = true;
        }
        return hasTap && hasStream && GetForegroundWindow() == window;
    }
    return false;
}

napi_value error(napi_env env, const char* code);

napi_value localClick(napi_env env, napi_callback_info info) {
    napi_value args[3]{}, result{};
    size_t count = 3;
    uint32_t ports[3]{};
    if (napi_get_cb_info(env, info, &count, args, nullptr, nullptr) != napi_ok || count != 3)
        return error(env, "local");
    for (size_t i = 0; i < count; ++i)
        if (napi_get_value_uint32(env, args[i], &ports[i]) != napi_ok) return error(env, "local");
    try {
        if (napi_get_boolean(env, ownsClick(ports[0], ports[1], ports[2]), &result) == napi_ok)
            return result;
    } catch (...) {}
    return error(env, "local");
}

struct Recorder {
    HWND window{};
    std::unique_ptr<voice::Microphone> mic;
    void clear() {
        mic.reset();
        window = nullptr;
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

napi_value frame(napi_env env, const char* phase, int peak) {
    napi_value obj{}, value{};
    if (napi_create_object(env, &obj) != napi_ok ||
        napi_create_string_utf8(env, phase, NAPI_AUTO_LENGTH, &value) != napi_ok ||
        napi_set_named_property(env, obj, "phase", value) != napi_ok ||
        napi_create_int32(env, peak, &value) != napi_ok ||
        napi_set_named_property(env, obj, "peak", value) != napi_ok)
        return error(env, "recorder");
    return obj;
}

enum class Op { Start, Poll, Finish, Cancel, Check };

template<Op op>
napi_value call(napi_env env, napi_callback_info info) {
    void* data{};
    if (napi_get_cb_info(env, info, nullptr, nullptr, nullptr, &data) != napi_ok || !data)
        return error(env, "recorder");
    auto& r = *static_cast<Recorder*>(data);
    auto fail = [&](const char* code) { r.clear(); return error(env, code); };
    try {
        if constexpr (op == Op::Check) {
            return buffer(env, voice::Samples(voice::rate / 2, 0));
        } else if constexpr (op == Op::Cancel) {
            r.clear();
            return nullptr;
        } else if constexpr (op == Op::Start) {
            if (r.window) return error(env, "busy");
            r.window = clientWindow();
            if (!r.foreground()) return fail("focus");
            r.mic = std::make_unique<voice::Microphone>();
            if (!r.mic->start()) return fail("recorder");
            if (!r.foreground()) return fail("focus");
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
            if (!r.mic || !r.mic->poll()) return fail("recorder");
            const bool full = r.mic->samples.size() >= voice::maxSamples;
            return frame(env, full ? "full" : "recording", r.mic->peak);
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
    if (!expose("localClick", localClick) || !expose("start", call<Op::Start>) ||
        !expose("poll", call<Op::Poll>) ||
        !expose("finish", call<Op::Finish>) || !expose("cancel", call<Op::Cancel>) ||
        !expose("selfTest", call<Op::Check>))
        return error(env, "recorder");
    return exports;
}
