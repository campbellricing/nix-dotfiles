{
  description = "NixOS + Caelestia";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";

    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    caelestia-shell = {
      url = "github:caelestia-dots/shell";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    ai-memory = {
      url = "github:akitaonrails/ai-memory";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { self, nixpkgs, home-manager, caelestia-shell, ai-memory, ... }@inputs: {
    nixosConfigurations.nixos = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      specialArgs = { inherit inputs; };
      modules = [
        ./configuration.nix
        ai-memory.nixosModules.default
        home-manager.nixosModules.home-manager
        {
          home-manager.useGlobalPkgs = true;
          home-manager.useUserPackages = true;
          # Move pre-existing files aside (→ *.hmbak) instead of failing when a
          # config path HM wants to manage already exists.
          home-manager.backupFileExtension = "hmbak";
          home-manager.extraSpecialArgs = { inherit inputs; };
          home-manager.users.campbells = import ./home.nix;
        }
      ];
    };
  };
}
