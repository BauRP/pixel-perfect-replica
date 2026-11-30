#pragma once
#include <cstdint>

// Inspect actual resampled output without inventing or modifying samples.
// A constant/DC-only waveform is not a usable musical recording.
class PcmSignal {
    int16_t firstLeft=0,firstRight=0;
    int64_t count=0;
    bool varying=false;
public:
    void observe(int16_t left,int16_t right) {
        if(count==0){firstLeft=left;firstRight=right;}
        else if(left!=firstLeft||right!=firstRight)varying=true;
        ++count;
    }
    bool complete(int64_t expected) const {
        return expected>0&&count==expected&&varying;
    }
};
