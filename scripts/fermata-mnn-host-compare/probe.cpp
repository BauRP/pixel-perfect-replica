// Compare real raw-ID inference; no synthetic token fallback.
#include <llm/llm.hpp>
#include <fstream>
#include <sstream>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <vector>
#include <string>
#include <algorithm>
#include <chrono>

using MNN::Transformer::Llm;
using MNN::Transformer::LlmStatus;

int main(int argc, char** argv) {
    try {
        const bool fresh = argc == 6 && std::string(argv[4]) == "--fresh";
        if (argc != 4 && !fresh) throw std::runtime_error("Expected config, prompts, output path [--fresh BAR_ID]");
        int bar = -1;
        if (fresh) {
            size_t consumed = 0;
            bar = std::stoi(argv[5], &consumed);
            if (consumed != std::string(argv[5]).size() || bar < 0 || bar >= 9507)
                throw std::runtime_error("Invalid original BAR ID");
        }
        std::ifstream input(argv[2]);
        if (!input) throw std::runtime_error("Cannot read verified prompts");
        std::vector<std::vector<int>> prompts;
        std::string line;
        while (std::getline(input, line)) {
            std::istringstream row(line);
            std::vector<int> ids;
            int id;
            while (row >> id) {
                if (id < 0 || id >= 9507 || ids.size() >= 128)
                    throw std::runtime_error("Invalid prompt ID or size");
                ids.push_back(id);
            }
            if (!row.eof() || ids.empty() || prompts.size() >= 4)
                throw std::runtime_error("Invalid prompt row");
            prompts.push_back(std::move(ids));
        }
        if ((!fresh && prompts.size() != 4) || (fresh && (prompts.empty() || prompts.size() > 2)))
            throw std::runtime_error("Unexpected number of original contexts");
        std::unique_ptr<Llm, decltype(&Llm::destroy)> model(Llm::createLLM(argv[1]), &Llm::destroy);
        const char* options = fresh
            ? R"({"backend_type":"cpu","thread_num":2,"reuse_kv":false,"sampler_type":"mixed","mixed_samplers":["penalty","topK","temperature"],"top_k":24,"temperature":0.70,"repetition_penalty":1.12,"frequency_penalty":0.0,"timeout_ms":110000})"
            : R"({"backend_type":"cpu","thread_num":1,"reuse_kv":false,"sampler_type":"greedy","timeout_ms":110000})";
        if (!model || !model->set_config(options) || !model->load())
            throw std::runtime_error("Cannot load real Fermata model");
        std::vector<std::vector<int>> output;
        for (const auto& prompt : prompts) {
            model->reset();
            model->generate_init();
            const int maximum = fresh ? 4096 - static_cast<int>(prompt.size()) : 48;
            const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(110);
            model->generate(prompt, fresh ? 1 : 16);
            std::vector<int> previous;
            for (;;) {
                if (fresh && std::chrono::steady_clock::now() >= deadline)
                    throw std::runtime_error("Fresh native generation deadline exceeded");
                const auto* ctx = model->getContext();
                if (!ctx || (ctx->status != LlmStatus::NORMAL_FINISHED &&
                             ctx->status != LlmStatus::MAX_TOKENS_FINISHED))
                    throw std::runtime_error("Actual inference failed");
                const auto& ids = ctx->output_tokens;
                if (ids.size() <= previous.size() || ids.size() > static_cast<size_t>(maximum) ||
                    ids.size() - previous.size() > 16 ||
                    !std::equal(previous.begin(), previous.end(), ids.begin()) ||
                    std::any_of(ids.begin(), ids.end(), [](int id){return id < 0 || id >= 9507;}))
                    throw std::runtime_error("Invalid actual incremental output");
                previous = ids;
                if ((fresh && ids.front() != bar) || ctx->status == LlmStatus::NORMAL_FINISHED ||
                    ids.size() == static_cast<size_t>(maximum)) break;
                model->generate(std::min(16, maximum - static_cast<int>(ids.size())));
            }
            output.push_back(std::move(previous));
        }
        std::ofstream result(argv[3]);
        if (!result) throw std::runtime_error("Cannot save actual output");
        for (const auto& row : output) {
            for (size_t i=0; i<row.size(); ++i) {
                if (i) result << ' ';
                result << row[i];
            }
            result << '\n';
        }
        result.close();
        if (!result) throw std::runtime_error("Incomplete output receipt");
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
