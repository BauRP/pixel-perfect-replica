# Request for the original Fermata-0.2B-v1 tokenizer_v2 decoder

Hi Haster,

We are integrating your original Fermata-0.2B-v1 checkpoint (revision 18b647098f579ee41db67c0ad4c7f7f39ce0eac1) into an offline Android music application using MNN. We can already run inference with the original 9507-token atomic vocabulary, but the published model repository contains vocab.json and bpe.json, not the bar-major REMI+ decoder mentioned in the model card.

Could you share a link to the original tokenizer_v2 decoding source (atomic token IDs/strings to MusicXML or MIDI) and its license? If the source cannot be released, an exact decoding specification and a few paired token sequences with their original decoded MIDI/MusicXML would also help, especially:

- TRK index to program/percussion-lane mapping and track changes;
- BEAT/SUBPOS/DURATION units and time-signature/tempo changes;
- velocity-bin mapping and the known drum pitch offset;
- EOS, incomplete bars and the original CONTINUE window format.

We want to reproduce your decoder faithfully rather than guess at the format. Thanks for releasing the model!

