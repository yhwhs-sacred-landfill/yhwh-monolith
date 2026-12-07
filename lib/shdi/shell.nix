{ pkgs ? import <nixpkgs> {} }:

pkgs.mkShell {
  packages = with pkgs; [ fontconfig freetype gnumake pkg-config python3 ];
}
