cmake_minimum_required(VERSION 3.22)
project(soundworld_fermata_host_compare LANGUAGES C CXX)
# Developer-only native host executable. No Android APK or production runtime.
if(ANDROID OR NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
  message(FATAL_ERROR "Linux developer host only")
endif()
get_filename_component(MNN_SOURCE "${MNN_SOURCE}" ABSOLUTE)
if(NOT EXISTS "${MNN_SOURCE}/transformers/llm/engine/include/llm/llm.hpp")
  message(FATAL_ERROR "Pinned MNN checkout required")
endif()
option(SOUNDWORLD_TEXT_ONLY "Use the isolated modified MNN sources" OFF)
set(MNN_BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(MNN_SEP_BUILD OFF CACHE BOOL "" FORCE)
set(MNN_BUILD_LLM ON CACHE BOOL "" FORCE)
set(MNN_BUILD_LLM_OMNI OFF CACHE BOOL "" FORCE)
set(MNN_SUPPORT_TRANSFORMER_FUSE ON CACHE BOOL "" FORCE)
set(MNN_LOW_MEMORY ON CACHE BOOL "" FORCE)
set(MNN_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(MNN_BUILD_TEST OFF CACHE BOOL "" FORCE)
set(MNN_BUILD_BENCHMARK OFF CACHE BOOL "" FORCE)
set(MNN_LLM_BUILD_DEMO OFF CACHE BOOL "" FORCE)
set(MNN_BUILD_OPENCV OFF CACHE BOOL "" FORCE)
set(MNN_BUILD_AUDIO OFF CACHE BOOL "" FORCE)
set(MNN_OPENCL OFF CACHE BOOL "" FORCE)
set(LLM_SUPPORT_HTTP_RESOURCE OFF CACHE BOOL "" FORCE)
# Both host binaries use the same portable CPU path. Do not confuse this
# experiment with the Android ARM64 SIMD kernels.
set(MNN_USE_SSE OFF CACHE BOOL "" FORCE)
add_subdirectory("${MNN_SOURCE}" "${CMAKE_CURRENT_BINARY_DIR}/mnn" EXCLUDE_FROM_ALL)
# dflash uses std::isnan/isinf; original image headers supplied <cmath>
# transitively. Include it explicitly for this exact translation unit in
# BOTH host builds, without changing ARM64 candidate source or math code.
set_property(SOURCE "${MNN_SOURCE}/transformers/llm/engine/src/speculative_decoding/dflash.cpp"
  TARGET_DIRECTORY llm APPEND PROPERTY COMPILE_OPTIONS -include cmath)
# Name matches the existing exclusion module's exact link target. This is
# an executable, not the JNI shared object and never staged for Android.
add_executable(soundworld_fermata_mnn probe.cpp)
target_compile_features(soundworld_fermata_mnn PRIVATE cxx_std_17)
target_include_directories(soundworld_fermata_mnn PRIVATE
  "${MNN_SOURCE}/include" "${MNN_SOURCE}/transformers/llm/engine/include")
target_link_libraries(soundworld_fermata_mnn PRIVATE MNN)
target_link_options(soundworld_fermata_mnn PRIVATE "-Wl,--no-undefined")
if(SOUNDWORLD_TEXT_ONLY)
  include("${CMAKE_CURRENT_LIST_DIR}/../fermata-mnn-text-only/exclude-image.cmake")
  soundworld_exclude_image_registration("${MNN_SOURCE}")
endif()
