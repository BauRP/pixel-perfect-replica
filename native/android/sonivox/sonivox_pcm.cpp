// Own SoundWorld adapter for Sonivox EAS, using its real PCM output.
// Native library is not part of production APK until reviewed and packaged.
#ifndef SOUNDWORLD_SONIVOX_HOST_DIAGNOSTIC
#include <jni.h>
#else
#include <iostream>
#endif
#include <eas.h>
#include <cstdio>
#include <cstdint>
#include <vector>
#include <algorithm>
#include <stdexcept>
#include <memory>
#include <string>
#include "pcm_signal.hpp"

static int readAt(void* handle,void* bytes,int offset,int size){
    FILE* file=static_cast<FILE*>(handle);
    if(fseek(file,offset,SEEK_SET)!=0)return 0;
    return static_cast<int>(fread(bytes,1,size,file));
}
static int fileSize(void* handle){
    FILE* file=static_cast<FILE*>(handle);
    if(fseek(file,0,SEEK_END)!=0)return -1;
    return static_cast<int>(ftell(file));
}
struct Engine {
    EAS_DATA_HANDLE data=nullptr;
    EAS_HANDLE stream=nullptr;
    ~Engine(){if(stream&&data)EAS_CloseFile(data,stream);if(data)EAS_Shutdown(data);}
};
// Shared renderer: developer-side host target is never linked into the APK.
template <class Cancelled>
static int64_t renderRealSonivox(const std::string& midi,const std::string& pcm,int64_t frames,Cancelled isCancelled){
#ifdef SOUNDWORLD_SONIVOX_HOST_DIAGNOSTIC
        constexpr int64_t minFrames=48000LL;
#else
        constexpr int64_t minFrames=60*48000LL;
#endif
        if(frames<minFrames||frames>120*48000LL)throw std::runtime_error("Invalid score duration");
        if(isCancelled())throw std::runtime_error("Cancelled synthesis");
        using File=std::unique_ptr<FILE,decltype(&fclose)>;
        File input(fopen(midi.c_str(),"rb"),&fclose),output(fopen(pcm.c_str(),"wb"),&fclose);
        if(!input||!output)throw std::runtime_error("Cannot open local score");
        Engine e;
        if(EAS_Init(&e.data)!=EAS_SUCCESS||!e.data)throw std::runtime_error("EAS init");
        EAS_FILE file{};file.handle=input.get();file.readAt=readAt;file.size=fileSize;
        if(EAS_OpenFile(e.data,&file,&e.stream)!=EAS_SUCCESS||!e.stream||
           EAS_Prepare(e.data,e.stream)!=EAS_SUCCESS)throw std::runtime_error("EAS open");
        const auto* config=EAS_Config();
        if(!config||config->numChannels!=2||config->sampleRate!=22050||
           config->mixBufferSize<=0||config->mixBufferSize>4096||sizeof(EAS_PCM)!=2)
            throw std::runtime_error("Unsupported synth format");
        // Resample the actual stereo waveform incrementally. Exact rational
        // phase keeps chunk boundaries continuous, with bounded RAM.
        std::vector<EAS_PCM> block(config->mixBufferSize*2);
        std::vector<int16_t> out;out.reserve(8192);
        int64_t sourceIndex=-1,nextOutput=0;
        PcmSignal signal;
        int16_t previous[2]={0,0};
        while(nextOutput<frames){
            if(isCancelled())
                throw std::runtime_error("Cancelled synthesis");
            EAS_STATE state;
            if(EAS_State(e.data,e.stream,&state)!=EAS_SUCCESS||
               state==EAS_STATE_ERROR||state==EAS_STATE_STOPPED)
                throw std::runtime_error("Synth ended before requested duration");
            EAS_I32 count=0;
            if(EAS_Render(e.data,block.data(),config->mixBufferSize,&count)!=EAS_SUCCESS||
               count<=0||count>config->mixBufferSize)throw std::runtime_error("EAS render");
            for(int i=0;i<count&&nextOutput<frames;i++){
                ++sourceIndex;
                const int16_t current[2]={static_cast<int16_t>(block[i*2]),static_cast<int16_t>(block[i*2+1])};
                if(sourceIndex==0){previous[0]=current[0];previous[1]=current[1];}
                while(nextOutput<frames&&nextOutput*22050LL<=sourceIndex*48000LL){
                    const int64_t fraction=sourceIndex==0?48000:
                        nextOutput*22050LL-(sourceIndex-1)*48000LL;
                    for(int c=0;c<2;c++){
                        const int64_t sample=(previous[c]*(48000-fraction)+current[c]*fraction)/48000;
                        out.push_back(static_cast<int16_t>(sample));
                    }
                    signal.observe(out[out.size()-2],out.back());
                    ++nextOutput;
                    if(out.size()>=8192){
                        if(fwrite(out.data(),sizeof(int16_t),out.size(),output.get())!=out.size())
                            throw std::runtime_error("PCM write failed");
                        out.clear();
                    }
                }
                previous[0]=current[0];previous[1]=current[1];
            }
        }
        if(!signal.complete(frames))
            throw std::runtime_error("Synth returned silent or constant PCM");
        if(isCancelled())
            throw std::runtime_error("Cancelled synthesis");
        if(!out.empty()&&fwrite(out.data(),sizeof(int16_t),out.size(),output.get())!=out.size())
            throw std::runtime_error("PCM write failed");
        if(fflush(output.get())!=0)throw std::runtime_error("PCM flush failed");
        return nextOutput;
}
#ifndef SOUNDWORLD_SONIVOX_HOST_DIAGNOSTIC
static std::string path(JNIEnv* env,jstring value){
    if(!value)throw std::runtime_error("Missing private file path");
    const char* chars=env->GetStringUTFChars(value,nullptr);
    if(!chars)throw std::runtime_error("Invalid path");
    std::string result(chars);env->ReleaseStringUTFChars(value,chars);return result;
}
extern "C" JNIEXPORT jlong JNICALL
Java_kz_soundworld_ar_SoundWorldFermataPlugin_renderSonivoxFile(
    JNIEnv* env,jclass,jstring midiPath,jstring pcmPath,jlong frames,jobject cancelled){
    try{
        if(!cancelled)throw std::runtime_error("Missing render cancellation");
        jclass flagType=env->GetObjectClass(cancelled);
        if(!flagType)throw std::runtime_error("Missing cancellation type");
        jmethodID getFlag=env->GetMethodID(flagType,"get","()Z");
        env->DeleteLocalRef(flagType);
        if(!getFlag)throw std::runtime_error("Missing cancellation method");
        const auto midi=path(env,midiPath),pcm=path(env,pcmPath);
        return static_cast<jlong>(renderRealSonivox(midi,pcm,frames,[&](){
            return env->CallBooleanMethod(cancelled,getFlag)||env->ExceptionCheck();
        }));
    }catch(const std::exception& error){
        if(env->ExceptionCheck())return 0;
        jclass type=env->FindClass("java/lang/IllegalStateException");
        if(type)env->ThrowNew(type,error.what());
        return 0;
    }
}

#else
// Explicit build-host smoke test only. The input is the strictly accepted
// MIDI exported from an actual Fermata trace, never a fabricated test score.
int main(int argc,char** argv){
    if(argc!=4)return 2;
    try{
        std::size_t used=0;
        const std::string raw=argv[3];
        const auto frames=std::stoll(raw,&used);
        if(used!=raw.size()||std::string(argv[1])==argv[2])
            throw std::runtime_error("Invalid host diagnostic paths or frames");
        const auto count=renderRealSonivox(argv[1],argv[2],frames,[](){return false;});
        std::cout<<"SONIVOX_HOST_REAL_PCM "<<count<<" frames, stereo 48000 Hz"<<std::endl;
        return 0;
    }catch(const std::exception& error){
        // The workflow uses a new private temp output; never publish partial audio.
        if(std::string(argv[1])!=argv[2])std::remove(argv[2]);
        std::cerr<<error.what()<<std::endl;
        return 1;
    }
}
#endif
