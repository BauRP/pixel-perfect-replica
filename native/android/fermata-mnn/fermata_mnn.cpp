// SoundWorld AR: invoke the actual Alibaba MNN 3.6.1 raw-token interface.
// Built only with the official MNN checkout, no placeholder native code.
#include <jni.h>
#include <llm/llm.hpp>
#include <memory>
#include <string>
#include <vector>
#include <stdexcept>
#include <algorithm>
#include <chrono>

using MNN::Transformer::Llm;

static void fail(JNIEnv* env, const char* text) {
    jclass type=env->FindClass("java/lang/IllegalStateException");
    if(type)env->ThrowNew(type,text);
}

extern "C" JNIEXPORT jintArray JNICALL
Java_kz_soundworld_ar_SoundWorldFermataPlugin_generateMnnIdsGuarded(
    JNIEnv* env,jclass,jstring configPath,jintArray input,jint maximum,jint threads,jint diversity,jint requiredFirstId,jint timeoutMs,jobject cancelled,jobject outputGuard) {
    try {
        if(!configPath||!input||maximum<1||maximum>4096||threads<1||threads>4||diversity<0||diversity>2||
           requiredFirstId< -1||requiredFirstId>=9507||timeoutMs<1||timeoutMs>110000)
            throw std::runtime_error("Invalid model request");
        if(!cancelled)throw std::runtime_error("Missing generation cancellation");
        jclass flagType=env->GetObjectClass(cancelled);
        if(!flagType)throw std::runtime_error("Missing cancellation type");
        jmethodID getFlag=env->GetMethodID(flagType,"get","()Z");
        env->DeleteLocalRef(flagType);
        if(!getFlag)throw std::runtime_error("Missing cancellation method");
        if(!outputGuard)throw std::runtime_error("Missing original output guard");
        jclass guardType=env->GetObjectClass(outputGuard);
        if(!guardType)throw std::runtime_error("Missing output guard type");
        jmethodID acceptBatch=env->GetMethodID(guardType,"accept","([I)V");
        env->DeleteLocalRef(guardType);
        if(!acceptBatch)throw std::runtime_error("Missing output guard method");
        // One monotonic deadline covers model load and ALL decode batches.
        // The native library may block within one call; reject late results
        // immediately once control returns instead of granting another budget.
        const auto deadline=std::chrono::steady_clock::now()+std::chrono::milliseconds(timeoutMs);
        auto checkCancelled=[&](){
            if(std::chrono::steady_clock::now()>=deadline)
                throw std::runtime_error("MNN invocation exceeded total deadline");
            if(env->CallBooleanMethod(cancelled,getFlag)||env->ExceptionCheck())
                throw std::runtime_error("Cancelled MNN generation");
        };
        checkCancelled();
        const jsize count=env->GetArrayLength(input);
        if(count<1||count>4095||count+maximum>4096)throw std::runtime_error("Invalid prompt length");
        std::vector<jint> javaIds(count);
        env->GetIntArrayRegion(input,0,count,javaIds.data());
        if(env->ExceptionCheck())return nullptr;
        std::vector<int> ids(javaIds.begin(),javaIds.end());
        for(int id:ids)if(id<0||id>=9507)throw std::runtime_error("Invalid token");
        const char* path=env->GetStringUTFChars(configPath,nullptr);
        if(!path)return nullptr;
        std::string config(path);
        env->ReleaseStringUTFChars(configPath,path);
        std::unique_ptr<Llm,decltype(&Llm::destroy)> model(
            Llm::createLLM(config),&Llm::destroy);
        if(!model)throw std::runtime_error("Cannot open MNN config");
        // Keep the checkpoint and original IDs intact. Diversity controls
        // sampling of actual model logits rather than fabricated melodies.
        const char* temperature=diversity==0?"0.60":diversity==1?"0.70":"0.90";
        const char* topK=diversity==0?"16":diversity==1?"24":"40";
        const std::string options="{\"backend_type\":\"cpu\",\"thread_num\":"+std::to_string(threads)+
            ",\"reuse_kv\":false,\"sampler_type\":\"mixed\",\"mixed_samplers\":[\"penalty\",\"topK\",\"temperature\"],"+
            "\"top_k\":"+topK+",\"temperature\":"+temperature+
            ",\"repetition_penalty\":1.12,\"frequency_penalty\":0.0,\"timeout_ms\":"+std::to_string(timeoutMs)+"}";
        if(!model->set_config(options))
            throw std::runtime_error("Cannot configure actual weights");
        checkCancelled();
        if(!model->load())throw std::runtime_error("Cannot load actual weights");
        checkCancelled();
        model->generate_init();
        // MNN 3.6.1 generate(int) continues the same prefilled context;
        // ArGeneration retains output_tokens and KV between calls.
        // No additional prompt, re-sampling or invented tokens.
        using MNN::Transformer::LlmStatus;
        constexpr int chunk=16;
        // A new score has one mandatory first token. Ask the actual model for
        // just that token before spending another batch on a rejected score.
        // For continuation, preserve the existing prefill/batch path.
        const int firstBatch=requiredFirstId>=0?1:std::min(static_cast<int>(maximum),chunk);
        model->generate(ids,firstBatch);
        size_t checked=0;
        for(;;){
            checkCancelled();
            const auto* context=model->getContext();
            if(!context)throw std::runtime_error("Missing MNN context");
            const auto size=context->output_tokens.size();
            if(size==0||size>static_cast<size_t>(maximum))
                throw std::runtime_error("No valid MNN output");
            if(context->status!=LlmStatus::NORMAL_FINISHED&&context->status!=LlmStatus::MAX_TOKENS_FINISHED)
                throw std::runtime_error("MNN generation failed");
            // The verified atomic BAR ID comes from Android's original
            // vocabulary. A wrong first token is returned unchanged as a
            // short rejected sample, instead of spending the whole budget.
            if(requiredFirstId>=0&&context->output_tokens.front()!=requiredFirstId)break;
            // Inspect each actual new token before another costly MNN batch.
            // Preserve the existing short first-BAR rejection for TS retry.
            if(size<checked||size-checked>static_cast<size_t>(chunk))
                throw std::runtime_error("Invalid MNN output increment");
            if(size>checked){
                std::vector<jint> batch(context->output_tokens.begin()+checked,context->output_tokens.end());
                jintArray batchIds=env->NewIntArray(static_cast<jsize>(batch.size()));
                if(!batchIds||env->ExceptionCheck())return nullptr;
                env->SetIntArrayRegion(batchIds,0,static_cast<jsize>(batch.size()),batch.data());
                if(!env->ExceptionCheck())env->CallVoidMethod(outputGuard,acceptBatch,batchIds);
                env->DeleteLocalRef(batchIds);
                if(env->ExceptionCheck())return nullptr;
                checked=size;
            }
            checkCancelled();
            if(context->status==LlmStatus::NORMAL_FINISHED)break;
            if(size==static_cast<size_t>(maximum))break;
            model->generate(std::min(chunk,static_cast<int>(maximum-size)));
            checkCancelled();
            const auto* continued=model->getContext();
            if(!continued||continued->output_tokens.size()<=size)
                throw std::runtime_error("MNN continuation made no progress");
        }
        checkCancelled();
        const auto* finished=model->getContext();
        if(!finished)throw std::runtime_error("Missing final MNN context");
        const auto& result=finished->output_tokens;
        std::vector<jint> output;
        output.reserve(result.size());
        for(int id:result){
            if(id<0||id>=9507)throw std::runtime_error("Unknown output token");
            output.push_back(id);
        }
        jintArray array=env->NewIntArray(static_cast<jsize>(output.size()));
        if(array)env->SetIntArrayRegion(array,0,static_cast<jsize>(output.size()),output.data());
        return array;
    }catch(const std::exception& e){
        if(!env->ExceptionCheck())fail(env,e.what());
    }catch(...){
        fail(env,"Native MNN exception");
    }
    return nullptr;
}
