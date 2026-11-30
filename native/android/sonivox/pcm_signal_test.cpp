#include "pcm_signal.hpp"
#include <cassert>
int main(){
    PcmSignal silence;
    silence.observe(0,0);silence.observe(0,0);
    assert(!silence.complete(2));
    PcmSignal dc;
    dc.observe(123,-123);dc.observe(123,-123);
    assert(!dc.complete(2));
    PcmSignal variation;
    variation.observe(0,0);variation.observe(0,-1);
    assert(variation.complete(2));
    assert(!variation.complete(1));
    assert(!variation.complete(3));
    assert(!PcmSignal().complete(0));
}
