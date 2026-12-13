// Metro turns an imported image into an asset id (a number) that <Image source> takes.
declare module '*.png' {
  const asset: number;
  export default asset;
}
