/** True in the Android app's build (Vite mode `android`); a dependency-free module so lazy code can test it without loading `phone/index`. */
export function isPhoneBuild(): boolean {
  return import.meta.env.MODE === 'android';
}
