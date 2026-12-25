#![cfg(target_os = "windows")]

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::fs::File;
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;

pub struct SysAudioCapture {
    stop_tx: Option<mpsc::Sender<()>>,
    join: Option<JoinHandle<()>>,
    pub wav_path: PathBuf,
}

fn write_wav_header<W: Write>(
    w: &mut W,
    sample_rate: u32,
    channels: u16,
    bits_per_sample: u16,
    data_bytes: u32,
) -> std::io::Result<()> {
    let byte_rate = sample_rate * channels as u32 * (bits_per_sample as u32 / 8);
    let block_align = channels * (bits_per_sample / 8);
    let riff_size = 36u32.saturating_add(data_bytes);

    w.write_all(b"RIFF")?;
    w.write_all(&riff_size.to_le_bytes())?;
    w.write_all(b"WAVE")?;
    w.write_all(b"fmt ")?;
    w.write_all(&16u32.to_le_bytes())?;
    w.write_all(&1u16.to_le_bytes())?; // PCM
    w.write_all(&channels.to_le_bytes())?;
    w.write_all(&sample_rate.to_le_bytes())?;
    w.write_all(&byte_rate.to_le_bytes())?;
    w.write_all(&block_align.to_le_bytes())?;
    w.write_all(&bits_per_sample.to_le_bytes())?;
    w.write_all(b"data")?;
    w.write_all(&data_bytes.to_le_bytes())?;
    Ok(())
}

impl SysAudioCapture {
    pub fn start(wav_path: PathBuf) -> Result<Self, String> {
        let host = cpal::default_host();
        let device = host
            .default_output_device()
            .ok_or_else(|| "No default output audio device found".to_string())?;
        let config = device
            .default_output_config()
            .map_err(|e| format!("Failed to get default output config: {e}"))?;

        let sample_format = config.sample_format();
        let stream_config: cpal::StreamConfig = config.into();
        let sample_rate = stream_config.sample_rate.0;
        let channels = stream_config.channels;

        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
        let wav_clone = wav_path.clone();

        let join = std::thread::spawn(move || {
            let file = match File::create(&wav_clone) {
                Ok(f) => f,
                Err(e) => {
                    let _ = ready_tx.send(Err(format!("Failed to create temp WAV: {e}")));
                    return;
                }
            };
            let mut writer = BufWriter::new(file);
            if let Err(e) = write_wav_header(&mut writer, sample_rate, channels, 16, 0) {
                let _ = ready_tx.send(Err(format!("Failed to write WAV header: {e}")));
                return;
            }

            let writer_arc = Arc::new(Mutex::new(writer));
            let bytes_written = Arc::new(Mutex::new(0u32));

            let err_fn = |err| {
                eprintln!("WASAPI loopback error: {err}");
            };

            let w_cb = writer_arc.clone();
            let b_cb = bytes_written.clone();

            let stream_res = match sample_format {
                cpal::SampleFormat::F32 => device.build_input_stream(
                    &stream_config,
                    move |data: &[f32], _: &cpal::InputCallbackInfo| {
                        if let Ok(mut w) = w_cb.lock() {
                            let mut count = 0u32;
                            for &sample in data {
                                let clamped = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
                                if w.write_all(&clamped.to_le_bytes()).is_ok() {
                                    count += 2;
                                }
                            }
                            if let Ok(mut b) = b_cb.lock() {
                                *b = b.saturating_add(count);
                            }
                        }
                    },
                    err_fn,
                    None,
                ),
                cpal::SampleFormat::I16 => device.build_input_stream(
                    &stream_config,
                    move |data: &[i16], _: &cpal::InputCallbackInfo| {
                        if let Ok(mut w) = w_cb.lock() {
                            let mut count = 0u32;
                            for &sample in data {
                                if w.write_all(&sample.to_le_bytes()).is_ok() {
                                    count += 2;
                                }
                            }
                            if let Ok(mut b) = b_cb.lock() {
                                *b = b.saturating_add(count);
                            }
                        }
                    },
                    err_fn,
                    None,
                ),
                _ => {
                    let _ = ready_tx.send(Err("Unsupported WASAPI sample format".to_string()));
                    return;
                }
            };

            let stream = match stream_res {
                Ok(s) => s,
                Err(e) => {
                    let _ = ready_tx.send(Err(format!("Failed to build loopback stream: {e}")));
                    return;
                }
            };

            if let Err(e) = stream.play() {
                let _ = ready_tx.send(Err(format!("Failed to start loopback stream: {e}")));
                return;
            }

            let _ = ready_tx.send(Ok(()));
            let _ = stop_rx.recv();
            drop(stream);

            let total_bytes = bytes_written.lock().map(|b| *b).unwrap_or(0);
            if let Ok(mut w) = writer_arc.lock() {
                let _ = w.flush();
                if let Ok(mut file) = w.get_mut().try_clone() {
                    if file.seek(SeekFrom::Start(0)).is_ok() {
                        let _ = write_wav_header(&mut file, sample_rate, channels, 16, total_bytes);
                        let _ = file.flush();
                    }
                }
            };
        });

        match ready_rx.recv_timeout(std::time::Duration::from_secs(3)) {
            Ok(Ok(())) => Ok(Self {
                stop_tx: Some(stop_tx),
                join: Some(join),
                wav_path,
            }),
            Ok(Err(e)) => {
                let _ = join.join();
                Err(e)
            }
            Err(_) => Err("Timed out initializing system audio capture".to_string()),
        }
    }

    pub fn stop(mut self) -> PathBuf {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        if let Some(j) = self.join.take() {
            let _ = j.join();
        }
        self.wav_path
    }
}
