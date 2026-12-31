#pragma once
#include <windows.h>
#include <mmsystem.h>
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <vector>

namespace voice {
constexpr DWORD rate = 16000;
constexpr DWORD maxSeconds = 40;
constexpr size_t maxSamples = rate * maxSeconds;
using Samples = std::vector<int16_t>;

// One format for the Windows device, wire WAV and the transcription endpoint.
inline WAVEFORMATEX format() {
    return {WAVE_FORMAT_PCM, 1, rate, rate * 2, 2, 16, 0};
}

inline std::vector<uint8_t> wave(const Samples& samples) {
    if (samples.empty() || samples.size() > maxSamples) return {};
    const uint32_t bytes = static_cast<uint32_t>(samples.size() * sizeof(int16_t));
    const uint32_t riffSize = 36 + bytes, fmtSize = 16;
    const auto fmt = format();
    std::vector<uint8_t> wav(44 + bytes);
    std::memcpy(wav.data(), "RIFF", 4);
    std::memcpy(wav.data() + 4, &riffSize, 4);
    std::memcpy(wav.data() + 8, "WAVEfmt ", 8);
    std::memcpy(wav.data() + 16, &fmtSize, 4);
    std::memcpy(wav.data() + 20, &fmt, fmtSize);
    std::memcpy(wav.data() + 36, "data", 4);
    std::memcpy(wav.data() + 40, &bytes, 4);
    std::memcpy(wav.data() + 44, samples.data(), bytes);
    return wav;
}

inline bool emit(const Samples& samples) {
    const auto wav = wave(samples);
    if (wav.empty()) return false;
    const HANDLE pipe = GetStdHandle(STD_OUTPUT_HANDLE);
    size_t offset = 0;
    while (offset < wav.size()) {
        DWORD n = 0;
        if (!WriteFile(pipe, wav.data() + offset, static_cast<DWORD>(wav.size() - offset), &n, nullptr)
            || n == 0) return false;
        offset += n;
    }
    return true;
}

class Microphone {
    static constexpr size_t count = 24;
    std::array<std::array<int16_t, rate / 20>, count> buffers_{};
    std::array<WAVEHDR, count> headers_{};
    HWAVEIN device_{};
    size_t prepared_ = 0;
    size_t next_ = 0;

    bool collect(bool requeue) {
        for (size_t i = 0; i < count; ++i) {
            auto& h = headers_[next_];
            if ((h.dwFlags & WHDR_DONE) == 0) break;
            if (h.dwBytesRecorded > h.dwBufferLength) return false;
            const size_t n = std::min<size_t>(h.dwBytesRecorded / 2, maxSamples - samples.size());
            const int16_t* pcm = buffers_[next_].data();
            for (size_t j = 0; j < n; ++j) peak = std::max(peak, std::abs(static_cast<int>(pcm[j])));
            samples.insert(samples.end(), pcm, pcm + n);
            next_ = (next_ + 1) % count;
            if (requeue && samples.size() < maxSamples) {
                h.dwBytesRecorded = 0;
                if (waveInAddBuffer(device_, &h, sizeof h) != MMSYSERR_NOERROR) return false;
            }
        }
        return true;
    }

public:
    Samples samples;
    int peak = 0;
    Microphone() = default;
    Microphone(const Microphone&) = delete;
    Microphone& operator=(const Microphone&) = delete;
    ~Microphone() { close(); }

    bool start() {
        samples.reserve(maxSamples);
        auto fmt = format();
        if (waveInOpen(&device_, WAVE_MAPPER, &fmt, 0, 0, CALLBACK_NULL) != MMSYSERR_NOERROR)
            return false;
        for (size_t i = 0; i < count; ++i) {
            auto& h = headers_[i];
            h.lpData = reinterpret_cast<char*>(buffers_[i].data());
            h.dwBufferLength = sizeof buffers_[i];
            if (waveInPrepareHeader(device_, &h, sizeof h) != MMSYSERR_NOERROR) return false;
            ++prepared_;
            if (waveInAddBuffer(device_, &h, sizeof h) != MMSYSERR_NOERROR) return false;
        }
        return waveInStart(device_) == MMSYSERR_NOERROR;
    }
    bool poll() {
        peak = peak * 3 / 4;
        return collect(true);
    }
    bool finish() {
        if (!device_ || waveInReset(device_) != MMSYSERR_NOERROR) return false;
        const bool ok = collect(false);
        close();
        return ok && samples.size() >= rate / 5;
    }
    void close() {
        if (!device_) return;
        waveInReset(device_);
        for (size_t i = 0; i < prepared_; ++i)
            waveInUnprepareHeader(device_, &headers_[i], sizeof(WAVEHDR));
        waveInClose(device_);
        device_ = nullptr;
    }
};
}  // namespace voice
